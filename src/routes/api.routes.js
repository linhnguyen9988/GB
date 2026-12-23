'use strict';
const apiAuth = require('../features/account/auth.api');
const apiCustomers = require('../features/customers/customers.api');
const apiDashboard = require('../features/admin/dashboard.api');
const apiLivecomments = require('../features/live/livecomments.api');
const apiMessages = require('../features/chat/messages.api');
const apiNotifications = require('../features/notifications/notifications.api');
const apiOrders = require('../features/orders/orders.api');
const apiPages = require('../features/facebook/pages.api');
const apiLucky = require('../features/live/lucky.api');

module.exports = function registerApiRoutes(app) {
    app.use('/api/auth', apiAuth);
    app.use('/api', require('../middleware/jwtAuth'));
    app.use('/api/shipping', require('../features/shipping-accounts/shipping.api'));
    app.use('/api/admin', require('../features/admin/admin.api'));
    app.use('/api/dashboard', apiDashboard);
    app.use('/api/messages', apiMessages);
    app.use('/api/payments', require('../features/bank/payments.api'));
    app.use('/api/livecomments', apiLivecomments);
    app.use('/api/customers', apiCustomers);
    app.use('/api/orders', apiOrders);
    app.use('/api/pages', apiPages);
    app.use('/api/notifications', apiNotifications);
    app.use('/api/lucky', apiLucky);
};
