'use strict';
const { validationResult } = require("express-validator");
const loginService = require("./loginService");
const jwt = require("jsonwebtoken");
const { JWT_SECRET, JWT_EXPIRES_IN, COOKIE_NAME, COOKIE_OPTIONS } = require("../../configs/jwtConfig");
const { loadUser } = require('../../middleware/jwtAuth');
const { getCareReturnPath, loginPath } = require('../order-care/carePath');

let getPageLogin = (req, res) => {
    return res.render("login.ejs", {
        errors: req.flash("errors"),
        returnTo: getCareReturnPath(req.query?.returnTo)
    });
};

let handleLogin = async (req, res) => {
    const returnTo = getCareReturnPath(req.body.returnTo);
    let errorsArr = [];
    const validationErrors = validationResult(req);
    if (!validationErrors.isEmpty()) {
        Object.values(validationErrors.mapped()).forEach(item => errorsArr.push(item.msg));
        req.flash("errors", errorsArr);
        return res.redirect(loginPath(returnTo));
    }

    try {
        const user = await loginService.handleLogin(req.body.username, req.body.password);

        const payload = { id: user.id, username: user.username, auth_version: user.auth_version || 0 };
        const token = jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });

        res.cookie(COOKIE_NAME, token, {
            ...COOKIE_OPTIONS,
            maxAge: 30 * 24 * 60 * 60 * 1000, // 30 ngày (ms)
        });

        return res.redirect(returnTo || '/');
    } catch (err) {
        req.flash("errors", err.message || err);
        return res.redirect(loginPath(returnTo));
    }
};

let checkLoggedIn = (req, res, next) => {
    const token = req.cookies[COOKIE_NAME];
    if (!token) {
        return res.redirect("/login");
    }
    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        req.user = decoded;
        next();
    } catch (err) {
        res.clearCookie(COOKIE_NAME, COOKIE_OPTIONS);
        return res.redirect("/login");
    }
};

// Phải kiểm tra giống hệt webAuth (loadUser). Nếu trang này cho là đã đăng nhập mà webAuth
// cho là chưa thì trình duyệt bị đẩy qua lại / <-> /login và báo "chuyển hướng quá nhiều lần".
let checkLoggedOut = async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!req.cookies[COOKIE_NAME]) return next();
    try {
        if (await loadUser(req)) return res.redirect(getCareReturnPath(req.query?.returnTo) || '/');
        res.clearCookie(COOKIE_NAME, COOKIE_OPTIONS);
    } catch (error) {
        console.error('Lỗi kiểm tra đăng nhập:', error.code || error.message); // vẫn hiện trang đăng nhập
    }
    next();
};

let postLogOut = (req, res) => {
    res.clearCookie(COOKIE_NAME, COOKIE_OPTIONS);
    return res.redirect("/login");
};

module.exports = {
    getPageLogin,
    handleLogin,
    checkLoggedIn,
    checkLoggedOut,
    postLogOut,
};
