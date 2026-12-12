'use strict';
const DBConnection = require("../../configs/DBConnection");
const SqlString = require('sqlstring');
const axios = require('axios');
const jwtAuth = require('../../middleware/jwtAuth');
const socket = require('../../socket');
const { AVA_DIR, GlobalPageID, GlobalPageID2 } = require('../../configs/constants');
const { LocDau } = require('../../utils/text');
const { attachAkaCount, dedupeByPerson } = require('../../services/akaService');
const { downloadAvatar } = require('../../utils/download');
const { getBrowser } = require('../../services/browserService');
const { getPageToken } = require('../../services/pageTokenService');
const { updateCustomers } = require('../../services/facebookCustomerLabels');
const { isNumeric } = require('../../utils/common');

module.exports = function registerCustomerRoutes(router) {
    router.post('/updateuserpsid', jwtAuth, async function (req, response) {
        const psid = String(req.body.psid || '').trim();
        const pageid = String(req.body.pageid || '').trim();
        if (!psid || !/^\d+$/.test(psid)) return response.status(400).json({ success: false, error: 'PSID không hợp lệ' });
        if (pageid !== GlobalPageID && pageid !== GlobalPageID2) return response.status(400).json({ success: false, error: 'Page ID không hợp lệ' });
        try {
            const token = await getPageToken(pageid);
            if (!token) return response.status(503).json({ success: false, error: 'Page chưa có token hoạt động' });
            const { withFacebookAppSecretProof } = require('../../services/facebookAppSecretProof');
            const graphUrl = 'https://graph.facebook.com/v23.0/' + encodeURIComponent(psid);
            let data = {};
            let profileGraphError = null;
            try {
                const profile = await axios.get(graphUrl, { params: withFacebookAppSecretProof(token, { fields: 'picture{url,is_silhouette},name', access_token: token }), timeout: 12000 });
                data = profile.data || {};
            } catch (profileError) {
                profileGraphError = profileError.response?.data?.error || null;
                console.error('[updateuserpsid] Graph profile failed page=' + pageid + ' psid=' + psid + ':', profileGraphError || profileError.message);
                // Some PSIDs reject the profile fields endpoint while the picture edge remains readable.
            }
            let avatarUrl = data.picture?.data?.url || '';
            if (!avatarUrl) {
                try {
                    const picture = await axios.get(graphUrl + '/picture', { params: withFacebookAppSecretProof(token, { redirect: 'false', type: 'large', access_token: token }), timeout: 12000 });
                    avatarUrl = picture.data?.data?.url || '';
                } catch (pictureError) {
                    const graphError = pictureError.response?.data?.error;
                    console.error('[updateuserpsid] Graph picture failed page=' + pageid + ' psid=' + psid + ':', graphError || pictureError.message);
                }
            }
            if (!data.name) {
                try {
                    const conversations = await axios.get('https://graph.facebook.com/v23.0/' + encodeURIComponent(pageid) + '/conversations', {
                        params: withFacebookAppSecretProof(token, {
                            user_id: psid, fields: 'id,participants,updated_time', limit: 10, access_token: token
                        }),
                        timeout: 12000
                    });
                    const participant = (conversations.data?.data || [])
                        .flatMap(conversation => conversation.participants?.data || [])
                        .find(item => String(item.id) === psid && item.name);
                    if (participant) data.name = participant.name;
                } catch (conversationError) {
                    const graphError = conversationError.response?.data?.error;
                    console.error('[updateuserpsid] Graph conversations failed page=' + pageid + ' psid=' + psid + ':', graphError || conversationError.message);
                }
            }
            if (!data.name && !avatarUrl) {
                const graphError = profileGraphError || null;
                return response.status(graphError ? 502 : 404).json({
                    success: false,
                    error: graphError?.message || 'Facebook không trả về tên hoặc avatar của khách',
                    graphCode: graphError?.code || null,
                    graphSubcode: graphError?.error_subcode || null
                });
            }
            await DBConnection.query('UPDATE khachhang SET fbname = COALESCE(NULLIF(?, \'\'), fbname), fbnamex = COALESCE(NULLIF(?, \'\'), fbnamex), avalink = COALESCE(NULLIF(?, \'\'), avalink) WHERE userid = ? AND pageid = ?', [data.name || '', data.name ? LocDau(data.name) : '', avatarUrl, psid, pageid]);
            let avatarSaved = true, avatarError = '';
            if (avatarUrl) {
                try { await downloadAvatar(avatarUrl, data.id || psid, AVA_DIR); }
                catch (error) { avatarSaved = false; avatarError = error.message; console.error('[updateuserpsid] Avatar download failed psid=' + psid + ':', error.message); }
            }
            return response.json({ success: true, data: { ...data, id: data.id || psid, picture: { data: { url: avatarUrl } } }, avatarSaved, avatarError, avatarAvailable: Boolean(avatarUrl) });
        } catch (error) {
            console.error('[updateuserpsid] Failed page=' + pageid + ' psid=' + psid + ':', error.response?.data || error.message);
            return response.status(500).json({ success: false, error: 'Không cập nhật được thông tin khách', detail: error.response?.data?.error?.message || error.message });
        }
    });

    router.get('/facebook-conversation/:psid', jwtAuth, async function (req, res) {
        const psid = String(req.params.psid || '').trim();
        const pageid = String(req.query.pageid || '').trim();
        if (!/^\d+$/.test(psid) || !/^\d+$/.test(pageid)) {
            return res.status(400).json({ error: 'PSID hoặc Page ID không hợp lệ' });
        }
        try {
            const token = await getPageToken(pageid);
            if (!token) return res.status(404).json({ error: 'Không tìm thấy Page token' });
            const { withFacebookAppSecretProof } = require('../../services/facebookAppSecretProof');
            const proofParams = values => withFacebookAppSecretProof(token, { ...values, access_token: token });
            const conversations = await axios.get(
                'https://graph.facebook.com/v23.0/' + encodeURIComponent(pageid) + '/conversations',
                { params: proofParams({ user_id: psid, fields: 'id,participants,updated_time', limit: 10 }), timeout: 15000 }
            );
            const conversation = (conversations.data?.data || []).find(item =>
                (item.participants?.data || []).some(person => String(person.id) === psid)
            );
            if (!conversation) return res.status(404).json({ error: 'Page chưa trả về hội thoại của PSID này' });
            const participant = (conversation.participants?.data || []).find(person => String(person.id) === psid);
            const messagesResponse = await axios.get(
                'https://graph.facebook.com/v23.0/' + encodeURIComponent(conversation.id) + '/messages',
                { params: proofParams({ fields: 'id,message,created_time,from,to,attachments', limit: 100 }), timeout: 20000 }
            );
            const messages = (messagesResponse.data?.data || []).map(message => ({
                id: message.id || '',
                text: message.message || '',
                createdTime: message.created_time || '',
                from: { id: String(message.from?.id || ''), name: message.from?.name || '' },
                attachments: (message.attachments?.data || []).map(attachment => ({
                    type: attachment.video_data ? 'video' : attachment.image_data ? 'image' : (attachment.mime_type || attachment.type || ''),
                    name: attachment.name || attachment.title || '',
                    url: attachment.image_data?.url || attachment.video_data?.url || attachment.file_url || attachment.url || '',
                    previewUrl: attachment.video_data?.preview_url || attachment.image_data?.url || ''
                })).filter(attachment => attachment.url)
            }));
            return res.json({ conversationId: conversation.id, pageId: pageid, psid, customerName: participant?.name || '', messages });
        } catch (error) {
            const graphError = error.response?.data?.error;
            console.error('[facebook-conversation] page=' + pageid + ' psid=' + psid + ':', graphError || error.message);
            return res.status(error.response ? 502 : 500).json({
                error: graphError?.message || 'Không tải được hội thoại trực tiếp từ Messenger',
                graphCode: graphError?.code || null,
                graphSubcode: graphError?.error_subcode || null
            });
        }
    });

    router.post('/updateaddress', jwtAuth, function (req, res) {
        var address = req.body.address;
        var userid = req.body.userid;
        DBConnection.query(SqlString.format(` UPDATE khachhang SET diachi=? WHERE userid=?`, [address, userid]),
            function (error, data) {
                if (error) {
                    throw error;
                }
                else {
                    res.json({
                        data: userid
                    });
                }
            });
    });

    router.post('/updateaddress2', jwtAuth, function (req, res) {
        var address = req.body.address;
        var userid = req.body.userid;
        var sql = SqlString.format(` UPDATE khachhang SET diachi=? WHERE userid=?`, [address, userid]);
        DBConnection.query(sql,
            function (error, data) {
                if (error) {
                    throw error;
                }
                else {
                    res.json({
                        data: userid
                    });
                }
            });
    });

    router.post('/onupdatephone', jwtAuth, function (req, res) {
        var phone = req.body.phone;
        var userid = req.body.userid;
        DBConnection.query(SqlString.format(` UPDATE khachhang SET phone=? WHERE userid=?`, [phone, userid]),
            function (error, data) {
                if (error) {
                    throw error;
                }
                else {
                    res.json({
                        data: userid
                    });
                }
            });
    });

    router.post('/onupdatenote', jwtAuth, function (req, res) {
        var note = req.body.note;
        var userid = req.body.userid;
        DBConnection.query(SqlString.format(` UPDATE khachhang SET note=? WHERE userid=?`, [note, userid]),
            function (error, data) {
                if (error) {
                    throw error;
                }
                else {
                    res.json({
                        data: userid
                    });
                }
            });
    });

    router.post('/onupdatelabel', jwtAuth, async function (req, res) {
        const { label, userid } = req.body;
        try {
            await updateCustomers('userid = ?', [userid], label, 'UPDATE khachhang SET label = ? WHERE userid = ?', [label, userid]);
            res.json({ data: userid });
        } catch (error) {
            console.error('Lỗi cập nhật nhãn khách hàng:', error.code);
            res.status(500).json({ error: 'Không lưu được nhãn khách hàng' });
        }
    });

    router.post('/updaterealfbid', jwtAuth, function (req, res) {
        var realfbid = req.body.realfbid;
        var userid = req.body.userid;
        DBConnection.query(SqlString.format(` UPDATE khachhang SET realfbid=? WHERE userid=?`, [realfbid, userid]),
            function (error, data) {
                if (error) {
                    throw error;
                }
                else {
                    res.json({
                        data: realfbid
                    });
                }
            });
    });

    router.post('/getuserinfo', jwtAuth, function (request, response, next) {
        var stringforsearch = request.body.stringforsearch;
        var searchstring = LocDau(stringforsearch);

        if ((searchstring.length == 5 || searchstring.length == 12) && isNumeric(searchstring)) {
            const sqlQuery = `
            SELECT khachhang.* FROM lendon 
            INNER JOIN khachhang ON lendon.khid = khachhang.id 
            WHERE (lendon.statuscode != 501 AND lendon.statuscode != 504) AND lendon.realorderid LIKE ? AND time >= NOW() - INTERVAL 14 DAY
            ORDER BY lendon.id DESC
        `;
            const searchValue = `%${searchstring}%`;

            DBConnection.query(sqlQuery, [searchValue], function (error, data) {
                if (error) {
                    console.error(error);
                    return response.status(500).json({ error: 'Database query failed' });
                }

                if (data.length > 0) {
                    attachAkaCount(data, function (rows) { response.json({ data: rows }); });
                } else {
                    const phoneQuery = `SELECT * FROM khachhang WHERE phone LIKE ?`;
                    DBConnection.query(phoneQuery, [searchValue], function (error, data) {
                        if (error) {
                            console.error(error);
                            return response.status(500).json({ error: 'Database query failed' });
                        }
                        attachAkaCount(data, function (rows) { response.json({ data: rows }); });
                    });
                }
            });
            return;
        }

        var sdt = isNumeric(searchstring) ? 'phone' : 'fbnamex';
        const finalQuery = `SELECT * FROM khachhang WHERE ?? LIKE ? ORDER BY id DESC`;
        const finalValues = [sdt, `%${searchstring.replaceAll("'", "")}%`];

        DBConnection.query(finalQuery, finalValues, function (error, data) {
            if (error) {
                console.error(error);
                return response.status(500).json({ error: 'Database query failed' });
            }
            attachAkaCount(data, function (rows) { response.json({ data: rows }); });
        });
    });

    router.post('/updatephone', jwtAuth, async function (request, response) {
        const { userid, phone, realfbid = '', liveid, socketid } = request.body;
        try {
            await DBConnection.query('UPDATE khachhang SET phone=? WHERE userid=?', [phone, userid]);
            if (liveid || socketid) {
                let target = socket.getIo();
                if (liveid) target = target.to(liveid);
                if (socketid) target = target.to(socketid);
                target.emit('new-phone', { userid, phone, liveid });
            }
            const [othersRaw] = await DBConnection.query(
                "SELECT id,fbname,userid,realfbid,pageid,label,note,diachi,phone,threadid FROM khachhang WHERE phone=? AND userid<>? AND (realfbid IS NULL OR realfbid='' OR realfbid<>?) ORDER BY id DESC",
                [phone, userid, realfbid || '']
            );
            const others = dedupeByPerson(othersRaw);
            if (!others?.length) return response.json({ data: { message: 'OK' } });

            let xabom = 'none';
            const names = [];
            const uids = [];
            for (const customer of others) {
                const label = customer.label || '';
                names.push(customer.fbname);
                uids.push(customer.userid);
                if (label.includes('Xả')) xabom = 'Xả hàng';
                else if (label.includes('Bom')) xabom = 'Bom hàng';
                else if (label.includes('Có') && xabom === 'none') xabom = 'Có vấn đề';
            }
            const name = names.join(' - ');
            const akauid = uids.join(';') + ';';
            if (xabom === 'none') {
                await DBConnection.query('UPDATE khachhang SET aka=?, akauid=? WHERE phone=?', [name, akauid, phone]);
            } else {
                await updateCustomers('phone = ?', [phone], xabom,
                    'UPDATE khachhang SET aka=?, label=?, akauid=? WHERE phone=?', [name, xabom, akauid, phone]);
            }
            response.json({ data: { name, bom: xabom, list: others } });
        } catch (error) {
            console.error('Lỗi cập nhật số điện thoại khách hàng:', error.code);
            response.status(500).json({ error: 'Không hoàn tất được cập nhật số điện thoại' });
        }
    });

    router.post('/getakadetail', jwtAuth, function (req, res) {
        var phone = (req.body.phone || '').toString().replace(/\D/g, '');
        var userid = (req.body.userid || '').toString();
        var realfbid = (req.body.realfbid || '').toString();
        if (phone.length < 9) {
            return res.json({ data: [] });
        }
        DBConnection.query(
            SqlString.format("SELECT id,fbname,userid,realfbid,pageid,label,note,diachi,phone,threadid FROM khachhang WHERE phone=? AND userid<>? AND (realfbid IS NULL OR realfbid='' OR realfbid<>?) ORDER BY id DESC", [phone, userid, realfbid]),
            function (error, data) {
                if (error) {
                    console.error(error);
                    return res.status(500).json({ error: 'Database query failed' });
                }
                res.json({ data: dedupeByPerson(data) });
            });
    });

    router.post('/updateuser', jwtAuth, async function (request, response) {
        var phone = request.body.phone;
        var diachi = request.body.diachi;
        var userid = request.body.userid;
        var label = request.body.label;
        var note = request.body.note;
        var nuocngoai = request.body.nn;
        var realfbid = request.body.realfbid || '';
        var important = request.body.checknote ?? null;
        const where = realfbid.length > 0 ? 'userid = ? OR realfbid = ?' : 'userid = ?';
        const keys = realfbid.length > 0 ? [userid, realfbid] : [userid];
        try {
            await updateCustomers(where, keys, label,
                `UPDATE khachhang SET nuocngoai=?, phone=?, diachi=?, label=?, note=?, important=COALESCE(?, important) WHERE ${where}`,
                [nuocngoai, phone, diachi, label, note, important, ...keys]);
            response.json({ data: userid });
        } catch (error) {
            console.error('Lỗi cập nhật thông tin khách hàng:', error.code);
            response.status(500).json({ error: 'Không lưu được thông tin khách hàng' });
        }
    });
};
