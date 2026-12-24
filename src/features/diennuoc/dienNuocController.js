'use strict';
let handleDienNuoc = async (req, res) => {
    return res.render("diennuoc.ejs",{
        user: req.user,
        gbStandalone: true // màn hình riêng, không nằm trong khung 1 trang
    });
};

module.exports = {
    handleDienNuoc: handleDienNuoc,
};