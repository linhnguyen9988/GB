'use strict';
const DBConnection = require("../../configs/DBConnection");
const { get: getOrderStatus } = require('./public/js/order-status');

const ORDERS_PER_LOAD = 20; // số đơn mỗi lần kéo xuống

// Các tab trạng thái. codes: mã Viettel; đơn J&T lấy nhóm từ public/js/order-status.js.
const GROUPS = [
    { id: 'all', label: 'Tất cả', color: 'secondary' },
    { id: 'receiving', label: 'Chờ nhận', codes: [100, 102, 103, 104, 105, 106], color: 'secondary' },
    { id: 'shipping', label: 'Vận chuyển', codes: [200, 202, 300, 400, 401, 402, 403, 509], color: 'info' },
    { id: 'delivering', label: 'Đang giao', codes: [500, 508, 550], color: 'primary' },
    { id: 'success', label: 'Thành công', codes: [501], color: 'success' },
    { id: 'issue', label: 'Vấn đề', codes: [505, 506, 507, 515], color: 'warning' },
    { id: 'issue2', label: 'Xử lý hoàn', codes: [515, 551], color: 'danger' },
    { id: 'returned', label: 'Đã hoàn', codes: [504], color: 'danger' },
    { id: 'finished', label: 'Kết thúc', codes: [], color: 'secondary' },
    { id: 'cancelled', label: 'Đã hủy', codes: [101, 107, 201, 503, 510], color: 'secondary' }
];

function inGroup(order, group) {
    if (group.id === 'all') return true;
    return order.provider === 'J&T'
        ? getOrderStatus(order.provider, order.statuscode).group === group.id
        : group.codes.includes(Number(order.statuscode));
}

// after: "<thời gian ms>_<id>" của đơn cuối đang hiện, nên có đơn mới cũng không trùng, không sót.
async function findOrders({ start, end, search, after }) {
    let sql = `SELECT l.*, COALESCE(k.pageid, (
                SELECT legacy.pageid FROM khachhang legacy
                WHERE legacy.userid = l.userid ORDER BY legacy.id DESC LIMIT 1
            )) AS pageid
            FROM lendon l
            LEFT JOIN khachhang k ON k.id = l.khid
            WHERE DATE(l.time) BETWEEN ? AND ?`;
    const params = [start, end];
    if (search.trim() !== '') {
        sql += ' AND l.realorderid LIKE ?';
        params.push(`%${search}%`);
    }
    if (after) {
        const time = new Date(Number(after[1]));
        sql += ' AND (l.time < ? OR (l.time = ? AND l.id < ?))';
        params.push(time, time, Number(after[2]));
    }
    sql += ' ORDER BY l.time DESC, l.id DESC';
    const [rows] = await DBConnection.query(sql, params);
    return rows;
}

function buildGroup(group, rows, limit, filter) {
    const matched = rows.filter(order => inGroup(order, group));
    const orders = matched.slice(0, limit);
    const last = orders[orders.length - 1];
    const moreUrl = matched.length > orders.length
        ? '/donhang?' + new URLSearchParams({
            start_date: filter.start, end_date: filter.end, search: filter.search,
            more: group.id, after: new Date(last.time).getTime() + '_' + last.id
        })
        : '';
    return { ...group, count: matched.length, orders, moreUrl };
}

const handleOrder = async (req, res) => {
    try {
        const today = new Date();
        const sevenDaysAgo = new Date();
        sevenDaysAgo.setDate(today.getDate() - 7);
        const filter = {
            start: String(req.query.start_date || sevenDaysAgo.toISOString().split('T')[0]),
            end: String(req.query.end_date || today.toISOString().split('T')[0]),
            search: String(req.query.search || '')
        };

        if (req.query.more) { // kéo xuống: chỉ trả các đơn tiếp theo của một tab
            const group = GROUPS.find(item => item.id === req.query.more);
            const after = /^(\d{1,15})_(\d{1,12})$/.exec(String(req.query.after || ''));
            if (!group || !after) return res.status(400).send('Yêu cầu tải thêm không hợp lệ.');
            const rows = await findOrders({ ...filter, after });
            return res.render('donhangCards', { group: { ...buildGroup(group, rows, ORDERS_PER_LOAD, filter), isMore: true }, getOrderStatus });
        }

        const rows = await findOrders(filter);
        const keep = Math.min(Number.parseInt(req.query.keep, 10) || 0, 2000);
        const limit = Math.max(ORDERS_PER_LOAD, keep);
        return res.render('donhang.ejs', {
            user: req.user,
            groups: GROUPS.map(group => buildGroup(group, rows, limit, filter)),
            getOrderStatus,
            searchQuery: filter.search,
            startDate: filter.start,
            endDate: filter.end
        });
    } catch (error) {
        console.error("Lỗi tại handleOrder:", error);
        return res.status(500).send("Có lỗi xảy ra khi tải danh sách đơn hàng.");
    }
};

module.exports = {
    handleOrder: handleOrder,
};
