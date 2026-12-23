'use strict';

const BASE = 'https://partner.viettelpost.vn/v2/order/';

function isRejectedPrice(body) {
    return body?.error === true && !body?.data?.ORDER_NUMBER && !body?.ORDER_NUMBER &&
        /^Price does not apply to this itinerary!?$/i.test(String(body.message || '').trim());
}

async function createWithPriceRecovery(axios, payload, config, preprocess = value => value) {
    const first = await axios.post(BASE + 'createOrder', payload, config);
    if (!isRejectedPrice(first.data)) return first;

    // A business rejection has a known outcome. Never retry a timeout or an ambiguous response.
    console.warn('[Viettel tạo đơn] Hãng từ chối giá cước', JSON.stringify({
        reference: payload.ORDER_NUMBER, service: payload.ORDER_SERVICE,
        extras: payload.ORDER_SERVICE_ADD, weight: payload.PRODUCT_WEIGHT
    }));
    let quote;
    try {
        const response = await axios.post(BASE + 'getPriceAllNlp', {
            SENDER_ADDRESS: payload.SENDER_ADDRESS,
            RECEIVER_ADDRESS: preprocess(payload.RECEIVER_ADDRESS),
            PRODUCT_TYPE: payload.PRODUCT_TYPE,
            PRODUCT_WEIGHT: payload.PRODUCT_WEIGHT,
            PRODUCT_PRICE: payload.PRODUCT_PRICE,
            MONEY_COLLECTION: payload.MONEY_COLLECTION,
            ORDER_SERVICE_ADD: payload.ORDER_SERVICE_ADD,
            TYPE: 1
        }, { ...config, timeout: 15000 });
        quote = response.data;
    } catch (_) {
        return first;
    }
    const rates = Array.isArray(quote?.RESULT) ? quote.RESULT : quote?.data?.RESULT;
    const selected = Array.isArray(rates) && rates.some(rate => rate.MA_DV_CHINH === payload.ORDER_SERVICE);
    if (quote?.error === true || !selected) return first;

    // Keep the same reference, service, recipient, weight, COD and add-ons.
    // Revalidate availability, then retry exactly once without requiring a page reload.
    const retried = await axios.post(BASE + 'createOrder', payload, config);
    console.warn('[Viettel tạo đơn] Kiểm tra lại giá cước', JSON.stringify({
        reference: payload.ORDER_NUMBER, service: payload.ORDER_SERVICE,
        recovered: retried.data?.error === false && retried.data?.status === 200
    }));
    return retried;
}

module.exports = { createWithPriceRecovery, isRejectedPrice };
