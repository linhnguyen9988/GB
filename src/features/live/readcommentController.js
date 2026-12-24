'use strict';
const db = require('../../configs/DBConnection');

const handleReadComment = async (req, res, next) => {
  try {
    const [data] = await db.query(
      `SELECT ls.*, pl.status, pl.liveviews
       FROM livestream ls
       LEFT JOIN postlive pl ON pl.liveid = ls.id
       ORDER BY ls.idx DESC`
    );
    res.render('readcomment', { data, user: req.user, gbStandalone: true }); // màn hình riêng, không nằm trong khung 1 trang
  } catch (err) {
    next(err);
  }
};

module.exports = { handleReadComment };