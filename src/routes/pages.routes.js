'use strict';
const auth = require("../features/account/authValidation");
const dienNuocController = require("../features/diennuoc/dienNuocController");
const loadcommentController = require("../features/live/loadcommentController");
const loginController = require("../features/account/loginController");
const orderController = require("../features/orders/orderController");
const adminDashboardController = require("../features/admin/adminDashboardController");
const publicJourneyController = require("../features/orders/publicJourneyController");
const readcommentController = require("../features/live/readcommentController");
const registerController = require("../features/account/registerController");
const { REGISTER_PATH } = require('../configs/constants');
const { webAuth, requireAdmin } = require('../middleware/jwtAuth');
const shipping = require('../features/shipping-accounts/shippingAccounts');

module.exports = function registerPageRoutes(router) {
    router.use(async (req, res, next) => {
        if (req.method !== 'GET' || !req.user) return next();
        try {
            res.locals.activeCarrier = (await shipping.getDefault())?.carrier || null;
        } catch (error) {
            console.error('Lỗi đọc hãng lên đơn mặc định:', error.code || error.message);
            res.locals.activeCarrier = null;
        }
        // Bấm menu trong khung 1 trang (gb-shell.js): chỉ trả phần giữa, không trả menu và khung chat.
        res.vary('X-GB-Page');
        res.set('Cache-Control', 'private, no-cache'); // Safari mở lại tab cũ thì phải hỏi server
        if (req.get('X-GB-Page') === '1') {
            res.locals.gbPart = true;
            res.set({ 'X-GB-Page': '1', 'X-GB-Carrier': res.locals.activeCarrier || 'none', 'Cache-Control': 'no-store' });
        }
        next();
    });

    router.get('/khachhang', webAuth, function (req, res) {
        res.render('khachhang', { user: req.user });
    });

    router.get('/readcomment', webAuth, readcommentController.handleReadComment);

    router.get("/", webAuth, loadcommentController.handleLoadComment);
    router.get("/admin", webAuth, requireAdmin, adminDashboardController.show);
    router.get('/admin/returned-orders', webAuth, requireAdmin, require('../features/admin/returnedOrderReportController').show);
    router.get("/profile", webAuth, require("../features/account/personalProfileController").show);
    router.post('/profile/info', webAuth, require('../features/account/personalProfileController').updateProfile);
    router.post('/profile/revoke-sessions', webAuth, require('../features/account/personalProfileController').revokeSessions);
    router.post("/changepass", webAuth, require("../features/account/personalProfileController").changePassword);
    router.get("/diennuoc", webAuth, dienNuocController.handleDienNuoc);
    router.get("/donhang", webAuth, orderController.handleOrder);
    router.get('/care/:orderCode', require('../features/order-care/orderCareController').show);

    router.get("/journey", publicJourneyController.handleJourneySearch);
    router.get("/journey/:madonhang", publicJourneyController.handleJourneyDetail);
    router.get("/login", loginController.checkLoggedOut, loginController.getPageLogin);
    router.post("/login", loginController.handleLogin);

    router.get(REGISTER_PATH, registerController.getPageRegister);//register
    router.post(REGISTER_PATH, registerController.guardRegistration, auth.validateRegister, registerController.createNewUser);
    router.post("/logout", loginController.postLogOut);
};
