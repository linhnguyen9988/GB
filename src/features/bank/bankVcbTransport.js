'use strict';
const { spawn } = require('node:child_process');
// Vietcombank's public host times out with the server's Node HTTP client.
// Use the system HTTPS client, keeping URLs, headers and payload off process arguments.
async function request(options) {
    const url = new URL(options.url);
    if (
        url.protocol !== 'https:' ||
        !['vcbdigibank.vietcombank.com.vn', 'digiapp.vietcombank.com.vn'].includes(url.hostname)
    )
        throw Error('BANK_READ_ONLY_BLOCK');
    const quoted = value =>
        '"' +
        String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '\\r').replace(/\n/g, '\\n') +
        '"';
    const marker = '\n__GB_HTTP_STATUS__';
    const config = [
        'silent',
        'show-error',
        'include',
        'connect-timeout = 8',
        'max-time = 20',
        'max-redirs = 0',
        'url = ' + quoted(url.href),
        'request = ' + quoted(options.method),
        'write-out = ' + quoted(marker + '%{http_code}')
    ];
    for (const [name, value] of Object.entries(options.headers || {})) {
        if (value == null) continue;
        if (!/^[\w-]+$/.test(name) || /[\r\n]/.test(String(value))) throw Error('BANK_HTTP_INVALID_HEADER');
        config.push('header = ' + quoted(name + ': ' + value));
    }
    if (options.data !== undefined && options.data !== null)
        config.push(
            'data-binary = ' + quoted(typeof options.data === 'string' ? options.data : JSON.stringify(options.data))
        );
    return new Promise((resolve, reject) => {
        const child = spawn('curl', ['--config', '-'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
        const chunks = [],
            headers = [];
        let size = 0,
            headerSize = 0,
            failed = false;
        function fail() {
            if (failed) return;
            failed = true;
            child.kill();
            reject(Object.assign(new Error('BANK_CONNECTION_FAILED'), { code: 'BANK_CONNECTION_FAILED' }));
        }
        const timer = setTimeout(fail, 22000);
        child.on('error', fail);
        child.stdin.on('error', fail);
        child.stdout.on('data', part => {
            size += part.length;
            if (size > 8 * 1024 * 1024) return fail();
            chunks.push(part);
        });
        child.stderr.on('data', part => {
            headerSize += part.length;
            if (headerSize > 65536) return fail();
            headers.push(part);
        });
        child.on('close', code => {
            clearTimeout(timer);
            if (failed) return;
            try {
                if (code !== 0) throw Object.assign(new Error('BANK_CONNECTION_FAILED'), { transportExit: code });
                const output = Buffer.concat(chunks),
                    offset = output.lastIndexOf(marker);
                if (offset < 0)
                    throw Object.assign(new Error('BANK_CONNECTION_FAILED'), { transportStage: 'response-marker' });
                const status = Number(output.subarray(offset + marker.length).toString()),
                    responseHeaders = {};
                let body = output.subarray(0, offset),
                    rawHeaders = '';
                while (body.subarray(0, 5).toString() === 'HTTP/') {
                    const end = body.indexOf('\r\n\r\n');
                    if (end < 0) throw Error('BANK_CONNECTION_FAILED');
                    rawHeaders = body.subarray(0, end).toString();
                    body = body.subarray(end + 4);
                }
                if (!options.validateStatus(status))
                    throw Object.assign(new Error('BANK_HTTP_FAILED'), { response: { status } });
                for (const line of rawHeaders.split(/\r?\n/)) {
                    const match = /^([^:\s]+):\s*(.*)$/.exec(line);
                    if (!match) continue;
                    const name = match[1].toLowerCase();
                    if (name === 'set-cookie') (responseHeaders[name] || (responseHeaders[name] = [])).push(match[2]);
                    else responseHeaders[name] = match[2];
                }
                const data =
                    options.responseType === 'arraybuffer'
                        ? body
                        : options.responseType === 'text'
                          ? body.toString()
                          : JSON.parse(body.toString());
                resolve({ status, headers: responseHeaders, data });
            } catch (e) {
                reject(e);
            }
        });
        child.stdin.end(config.join('\n') + '\n');
    });
}
module.exports = { request };
