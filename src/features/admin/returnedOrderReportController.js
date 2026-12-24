'use strict';

const report = require('./returnedOrderReport');

async function show(req, res) {
    res.set('Cache-Control', 'no-store');
    let filter;
    try {
        // Mở trang luôn bắt đầu từ đơn đầu tiên, chỉ lúc kéo xuống (more=1) mới dùng số trang.
        filter = report.filters(req.query.more ? req.query : { ...req.query, page: 1 });
    } catch (error) {
        return res.status(400).send(error.message);
    }
    const view = {
        user: req.user, ...filter, url: changes => report.url(filter, changes),
        yesterday: report.shiftDay(filter.today, -1), pageSize: report.PAGE_SIZE
    };
    try {
        const data = await report.load(filter, { onlyOrders: Boolean(req.query.more) });
        if (req.query.more) return res.render('adminReturnedRows', { ...view, ...data });
        return res.render('adminReturnedOrders', { ...view, ...data, error: null });
    } catch (error) {
        console.error('[Báo cáo hoàn hàng]', error.code || error.message);
        if (req.query.more) return res.status(500).send('Không tải thêm được đơn hoàn.');
        return res.status(500).render('adminReturnedOrders', {
            ...view, days: [], totals: {}, orders: [], hasNext: false,
            error: 'Không tải được báo cáo hoàn hàng. Vui lòng thử lại.'
        });
    }
}

module.exports = { show };
