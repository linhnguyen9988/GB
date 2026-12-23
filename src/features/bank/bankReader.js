'use strict';
const { Worker } = require('node:worker_threads');
const { randomUUID } = require('node:crypto');
const pending = new Map();
let started = false,
    worker,
    stopping = false;
function start() {
    if (started) return;
    started = true;
    function spawn() {
        if (stopping) return;
        worker = new Worker(require.resolve('./bankReaderThread'));
        worker.on('message', message => {
            const request = pending.get(message?.id);
            if (!request) return;
            pending.delete(message.id);
            clearTimeout(request.timer);
            message.success ? request.resolve(message.result) : request.reject(new Error('BANK_AUTH_FAILED'));
        });
        worker.on('error', () => console.warn('[MB GB] Luồng đọc ngân hàng bị lỗi; đang chờ khởi động lại.'));
        worker.on('exit', () => {
            worker = null;
            if (!stopping) setTimeout(spawn, 60000).unref();
        });
    }
    function stop() {
        stopping = true;
        worker?.postMessage('stop');
    }
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    spawn();
}
function request(kind, accountId, answer) {
    if (!worker) return Promise.reject(new Error('BANK_READER_NOT_READY'));
    return new Promise((resolve, reject) => {
        const id = randomUUID();
        const timer = setTimeout(() => {
            pending.delete(id);
            reject(new Error('BANK_READER_TIMEOUT'));
        }, 10000);
        pending.set(id, { resolve, reject, timer });
        worker.postMessage({ id, kind, accountId, answer });
    });
}
module.exports = { start, request };
