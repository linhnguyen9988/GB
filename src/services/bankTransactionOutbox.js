'use strict';
const fs = require('node:fs/promises'), path = require('node:path'), crypto = require('node:crypto');
// These files are a temporary delivery queue only. MySQL is the history source.
class BankTransactionOutbox {
    constructor(dir, repository) {this.dir = dir; this.repository = repository;}
    async save(rows) {
        if (!rows.length) return;
        await fs.mkdir(this.dir, {recursive: true, mode: 0o700});
        const target = path.join(this.dir, crypto.randomUUID() + '.json'), temp = target + '.tmp';
        const handle = await fs.open(temp, 'wx', 0o600);
        try {await handle.writeFile(JSON.stringify(rows)); await handle.sync();} finally {await handle.close();}
        await fs.rename(temp, target);
    }
    async drain() {
        let names; try {names = await fs.readdir(this.dir);} catch (error) {if (error.code === 'ENOENT') return; throw error;}
        for (const name of names.sort()) {
            if (!/^[a-f0-9-]{36}\.json$/.test(name)) continue;
            const file = path.join(this.dir, name), rows = JSON.parse(await fs.readFile(file, 'utf8'));
            if (!Array.isArray(rows)) throw new Error('INVALID_PENDING_TRANSACTIONS');
            await this.repository.insertTransactions(rows);
            await fs.unlink(file);
        }
    }
}
module.exports = {BankTransactionOutbox};
