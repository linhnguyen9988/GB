'use strict';
if (!process.env.JWT_SECRET) {
    console.warn(
        '⚠️  Thiếu biến môi trường JWT_SECRET trong .env'
    );
}

module.exports = {
    JWT_SECRET: process.env.JWT_SECRET || 'dev-only-insecure-secret-please-set-JWT_SECRET-in-env',
    JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '30d',
    COOKIE_NAME: 'token',
    // Tạo và xóa cookie đăng nhập phải dùng chung các thuộc tính này.
    COOKIE_OPTIONS: { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/' },
};
