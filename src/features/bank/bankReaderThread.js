'use strict';
const fs = require('node:fs'),
    path = require('node:path'),
    os = require('node:os');
const { createHash } = require('node:crypto');
const accounts = require('./bankAccountStore');
const db = require('../../configs/DBConnection');
const repository = require('./bankTransactionRepository').createRepository(db);
const { BankTransactionOutbox } = require('./bankTransactionOutbox');
const { parentPort, isMainThread } = require('node:worker_threads');
const { normalize, guardClient, safeError, vnDate } = require('./bankReaderCore');
const STATE = process.env.BANK_STATE_DIR || path.join(os.homedir(), '.local/state/gb-bank-reader');
function writeStatus(value) {
    const temp = path.join(STATE, 'status.json.tmp');
    const fd = fs.openSync(temp, 'w', 0o600);
    try {
        fs.writeFileSync(fd, JSON.stringify(value, null, 2));
        fs.fsyncSync(fd);
    } finally {
        fs.closeSync(fd);
    }
    fs.renameSync(temp, path.join(STATE, 'status.json'));
}
async function run() {
    fs.mkdirSync(STATE, { recursive: true, mode: 0o700 });
    let stop = false,
        wake,
        lastMessage;
    parentPort?.on('message', message => {
        if (message === 'stop') {
            stop = true;
            wake?.();
        }
    });
    const clients = new Map(),
        sessions = new Map(),
        statusFile = path.join(STATE, 'status.json');
    let previous = {};
    if (fs.existsSync(statusFile)) previous = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
    parentPort?.on('message', message => {
        if (!message || typeof message !== 'object' || !message.id) return;
        const client = clients.get(message.accountId);
        try {
            if (message.kind === 'auth-info') {
                const result =
                    client?.state === 'connected'
                        ? { kind: 'connected', message: 'Đăng nhập thành công. Đang tự đồng bộ giao dịch.' }
                        : client?.mb.getAuthInfo?.() || {
                              kind: 'retry',
                              message: 'Đang khởi tạo tài khoản. Bấm đăng nhập lại nếu cần.'
                          };
                parentPort.postMessage({ id: message.id, success: true, result });
            } else if (message.kind === 'auth-answer') {
                if (!client?.mb.submitAuth) throw new Error('BANK_AUTH_NOT_READY');
                client.mb.submitAuth(message.answer);
                client.failures = 0;
                client.next = 0;
                client.state = 'pending';
                parentPort.postMessage({ id: message.id, success: true, result: {} });
                wake?.();
            }
        } catch (_) {
            parentPort.postMessage({ id: message.id, success: false });
        }
    });
    const oldStatuses = new Map((previous.accounts || []).map(row => [row.id, row]));
    try {
        await accounts.migrateLegacy();
        const outbox = new BankTransactionOutbox(path.join(STATE, 'db-pending'), repository);
        while (!stop) {
            try {
                await outbox.drain();
                const configs = await accounts.listAccounts(undefined, true),
                    ids = new Set(configs.map(c => c.id));
                const sessionKey = c =>
                    createHash('sha256')
                        .update(
                            JSON.stringify([
                                c.bank || 'mb',
                                c.username,
                                c.password,
                                ...((c.bank || 'mb') === 'mb' ? [] : [c.id])
                            ])
                        )
                        .digest('hex');
                const requiredSessions = new Set(configs.map(sessionKey));
                for (const [id] of clients) if (!ids.has(id)) clients.delete(id);
                for (const [id, session] of sessions) {
                    if (!requiredSessions.has(id)) {
                        await session.mb.client.destroy();
                        sessions.delete(id);
                    } else session.budget();
                }
                for (const config of configs) {
                    if (stop) break;
                    let client = clients.get(config.id);
                    if (!client || client.version !== config.updatedAt) {
                        if (client && client.version !== config.updatedAt) {
                            for (const [id, c] of clients) if (c.session === client.session) clients.delete(id);
                            await client.session.mb.client.destroy();
                            sessions.delete(sessionKey(config));
                        }
                        let session = sessions.get(sessionKey(config));
                        if (!session) {
                            let mb, budget;
                            if ((config.bank || 'mb') === 'mb') {
                                const { MB } = require('mbbank');
                                mb = new MB({ username: config.username, password: config.password, saveWasm: false });
                                budget = guardClient(mb);
                            } else {
                                mb = require('./bankOtherClients').create(config);
                                budget = () => mb.http?.reset();
                            }
                            session = { mb, budget, authPaused: false };
                            sessions.set(sessionKey(config), session);
                        }
                        const old = oldStatuses.get(config.id);
                        client = {
                            mb: session.mb,
                            session,
                            version: config.updatedAt,
                            failures: old?.version === config.updatedAt ? old.consecutiveFailures || 0 : 0,
                            state: 'pending',
                            lastSuccess: old?.lastSuccess || null,
                            next: 0
                        };
                        clients.set(config.id, client);
                    }
                    if (client.failures >= 3 || client.session.authPaused) {
                        client.state = client.mb.getAuthInfo ? 'auth_required' : 'paused_after_errors';
                        continue;
                    }
                    if (Date.now() < client.next) continue;
                    try {
                        const now = new Date();
                        const rows = await client.mb.getTransactionsHistory({
                            accountNumber: config.accountNumber,
                            fromDate: vnDate(new Date(now.getTime() - 48 * 3600000)),
                            toDate: vnDate(now)
                        });
                        if (!Array.isArray(rows))
                            throw Object.assign(new Error('No transaction array'), { code: 'INVALID_BANK_DATA' });
                        const normalized =
                            (config.bank || 'mb') === 'mb'
                                ? rows.map(row => normalize(row, config.accountNumber))
                                : rows;
                        if (
                            normalized.some(
                                row =>
                                    (row.bank || 'mb') !== (config.bank || 'mb') ||
                                    row.accountNumber !== config.accountNumber
                            )
                        )
                            throw Object.assign(new Error('Invalid bank data'), { code: 'INVALID_BANK_DATA' });
                        // Deleting an account must also discard the result of an already in-flight poll.
                        const stillActive = (await accounts.listAccounts()).some(
                            row => row.id === config.id && row.updatedAt === config.updatedAt
                        );
                        if (!stillActive) continue;
                        await outbox.save(normalized);
                        try {
                            await outbox.drain();
                        } catch (error) {
                            error.storageFailure = true;
                            throw error;
                        }
                        const added = 0;
                        Object.assign(client, {
                            state: 'connected',
                            failures: 0,
                            errorCode: null,
                            lastSuccess: new Date().toISOString(),
                            lastReadCount: rows.length,
                            newTransactions: added,
                            next: Date.now() + 60000
                        });
                        if (added) console.log('[MB reader] New transactions:', added, 'account', config.id.slice(-6));
                    } catch (error) {
                        if (error.code === 'BANK_AUTH_PENDING') {
                            Object.assign(client, {
                                state: 'awaiting_auth',
                                errorCode: error.code,
                                next: Date.now() + 15000
                            });
                            continue;
                        }
                        if (['BANK_AUTH_REQUIRED', 'BANK_AUTH_EXPIRED', 'BANK_PROTOCOL_CHANGED'].includes(error.code)) {
                            Object.assign(client, {
                                state: 'auth_required',
                                failures: 3,
                                errorCode: error.code,
                                next: Date.now() + 15000
                            });
                            continue;
                        }
                        if (error.storageFailure) {
                            Object.assign(client, {
                                state: 'storage_error',
                                errorCode: 'DB_WRITE_FAILED',
                                next: Date.now() + 30000
                            });
                            continue;
                        }
                        client.failures++;
                        if (/Login failed|biometric/i.test(error.message || '')) {
                            client.failures = 3;
                            client.session.authPaused = true;
                        }
                        Object.assign(client, {
                            state: client.failures >= 3 ? 'paused_after_errors' : 'read_error',
                            errorCode: safeError(error),
                            next: Date.now() + Math.min(900000, 60000 * 2 ** client.failures)
                        });
                    }
                }
                const states = configs.map(config => {
                    const c = clients.get(config.id);
                    return {
                        id: config.id,
                        bank: config.bank || 'mb',
                        account: '***' + config.accountNumber.slice(-4),
                        version: config.updatedAt,
                        state: c?.state || 'pending',
                        lastSuccess: c?.lastSuccess || null,
                        consecutiveFailures: c?.failures || 0,
                        errorCode: c?.errorCode || null,
                        lastReadCount: c?.lastReadCount || 0,
                        newTransactions: c?.newTransactions || 0
                    };
                });
                const lastSuccess =
                    states
                        .map(s => s.lastSuccess)
                        .filter(Boolean)
                        .sort()
                        .at(-1) || null;
                const state = !states.length
                    ? 'waiting_for_credentials'
                    : states.every(s => s.state === 'connected')
                      ? 'connected'
                      : states.some(s => s.state === 'connected')
                        ? 'partially_connected'
                        : states[0].state;
                writeStatus({
                    state,
                    readOnly: true,
                    integration: 'gb-admin',
                    storage: 'mysql',
                    updatedAt: new Date().toISOString(),
                    lastSuccess,
                    account: states.length === 1 ? states[0].account : '',
                    pollSeconds: 60,
                    totalStored: await repository.count(),
                    accounts: states
                });
                if (lastMessage !== state) {
                    console.log('[MB reader]', state);
                    lastMessage = state;
                }
            } catch (error) {
                writeStatus({
                    state: 'storage_error',
                    readOnly: true,
                    integration: 'gb-admin',
                    storage: 'mysql',
                    updatedAt: new Date().toISOString(),
                    lastSuccess: previous.lastSuccess || null,
                    errorCode: safeError(error),
                    accounts: []
                });
                console.warn('[MB reader]', safeError(error));
            }
            if (!stop)
                await new Promise(resolve => {
                    const timer = setTimeout(resolve, 15000);
                    wake = () => {
                        clearTimeout(timer);
                        resolve();
                    };
                });
        }
    } finally {
        for (const session of sessions.values()) await session.mb.client.destroy();
        parentPort?.close();
    }
}
// process.exit here ends only this worker thread, never the GB main thread.
if (!isMainThread)
    run().then(
        () => process.exit(0),
        error => {
            console.error('[MB GB]', safeError(error));
            process.exit(1);
        }
    );
module.exports = { run };
