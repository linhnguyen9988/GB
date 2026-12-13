'use strict';
const express = require("express");
require("../services/sharedViettelAccounts");

require('../configs/processHandlers');
require('../services/browserService');

const registerMessagesRoutes = require('./modules/messages.routes');
const registerNotificationRoutes = require('./modules/notification.routes');
const registerPrintRoutes = require('./modules/print.routes');
const registerViettelRoutes = require('./modules/viettel.routes');
const registerViettelAccountRoutes = require('./modules/viettelAccount.routes');
const registerOrderRoutes = require('./modules/order.routes');
const registerJtAddressRoutes = require('./modules/jtaddress.routes');
const registerJtexRoutes = require('./modules/jtex.routes');
const registerFacebookRoutes = require('./modules/facebook.routes');
const registerLiveCommentRoutes = require('./modules/liveComment.routes');
const registerCustomerRoutes = require('./modules/customer.routes');
const registerDienNuocRoutes = require('./modules/diennuoc.routes');
const registerPageRoutes = require('./modules/pages.routes');
const registerApiRoutes = require('./modules/api.routes');

const registerJtexWebhook = require('./webhooks/jtex.webhook');
const registerViettelWebhook = require('./webhooks/viettel.webhook');
const registerFacebookWebhook = require('./webhooks/facebook.webhook');
const registerStreamlabsWebhook = require('./webhooks/streamlabs.webhook');
const registerStreamlabsAlertWebhook = require('./webhooks/streamlabsAlert.webhook');
const registerBankNotifyWebhook = require('./webhooks/bankNotify.webhook');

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
