'use strict';
const express = require("express");
require("../features/viettel/sharedViettelAccounts");

require('../configs/processHandlers');
require('../features/facebook/browserService');

const registerMessagesRoutes = require('../features/chat/messages.routes');
const registerNotificationRoutes = require('../features/notifications/notification.routes');
const registerPrintRoutes = require('../features/print/print.routes');
const registerViettelRoutes = require('../features/viettel/viettel.routes');
const registerViettelAccountRoutes = require('../features/viettel/viettelAccount.routes');
const registerOrderRoutes = require('../features/orders/order.routes');
const registerJtAddressRoutes = require('../features/jt/jtaddress.routes');
const registerJtexRoutes = require('../features/jt/jtex.routes');
const registerFacebookRoutes = require('../features/facebook/facebook.routes');
const registerLiveCommentRoutes = require('../features/live/liveComment.routes');
const registerCustomerRoutes = require('../features/customers/customer.routes');
const registerDienNuocRoutes = require('../features/diennuoc/diennuoc.routes');
const registerPageRoutes = require('./pages.routes');
const registerApiRoutes = require('./api.routes');

const registerJtexWebhook = require('../features/jt/jtex.webhook');
const registerViettelWebhook = require('../features/viettel/viettel.webhook');
const registerFacebookWebhook = require('../features/facebook/facebook.webhook');
const registerStreamlabsWebhook = require('../features/live/streamlabs.webhook');
const registerStreamlabsAlertWebhook = require('../features/live/streamlabsAlert.webhook');
const registerBankNotifyWebhook = require('../features/bank/bankNotify.webhook');

let router = express.Router();

let initWebRoutes = (app) => {
    registerJtexWebhook(router);
    registerViettelWebhook(router);
    registerFacebookWebhook(router);
    registerStreamlabsWebhook(router);
    registerStreamlabsAlertWebhook(router);
    registerBankNotifyWebhook(router);

    router.use(require('../middleware/routePermissions'));
    registerMessagesRoutes(router);
    registerNotificationRoutes(router);
    registerPrintRoutes(router);
    registerViettelRoutes(router);
    registerViettelAccountRoutes(router);
    registerJtexRoutes(router);
    registerOrderRoutes(router);
    registerJtAddressRoutes(router);
    registerFacebookRoutes(router);
    registerLiveCommentRoutes(router);
    registerCustomerRoutes(router);
    registerDienNuocRoutes(router);

    registerPageRoutes(router);

    registerApiRoutes(app);

    return app.use("/", router);
};

module.exports = initWebRoutes;
