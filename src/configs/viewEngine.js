'use strict';
const express = require('express');
const fs = require('fs');
const path = require('path');

const SRC_DIR = path.join(__dirname, '..');
const FEATURES_DIR = path.join(SRC_DIR, 'features');

// Mỗi thư mục trong src/features có thể có thư mục con:
//   views/   -> file .ejs, gọi bằng tên như cũ: res.render('khachhang')
//   public/  -> file cho trình duyệt, link như cũ: /js/khachhang.js, /css/chat.css
// Thêm chức năng mới chỉ cần tạo thư mục, không phải khai báo ở đây.
// Tên file .ejs và link /js, /css không được trùng nhau giữa các thư mục.
function featureDirs(name) {
    return fs.readdirSync(FEATURES_DIR)
        .map(feature => path.join(FEATURES_DIR, feature, name))
        .filter(dir => fs.existsSync(dir));
}

function configViewEngine(app) {
    for (const dir of [path.join(SRC_DIR, 'public'), ...featureDirs('public')]) {
        app.use(express.static(dir));
    }
    app.set('view engine', 'ejs');
    app.set('views', [path.join(SRC_DIR, 'views'), ...featureDirs('views')]);
}

module.exports = configViewEngine;
