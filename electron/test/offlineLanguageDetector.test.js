'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { detectLanguage } = require('../api/offlineLanguageDetector');

test('two independent offline detectors agree on representative supported languages', async () => {
    const samples = {
        eng: 'The customer has asked if you can send the invoice tomorrow, because the order will be delivered to the office in the afternoon.',
        spa: 'Por favor envíame la factura mañana y dime cuándo estará listo el pedido para la entrega al cliente.',
        por: 'Não é possível enviar o produto até que você confirme o endereço de entrega. Estamos aguardando a sua resposta para fazer o pagamento e organizar o transporte.',
        fra: 'Veuillez envoyer la facture demain et indiquez moi quand la commande sera prête pour livraison à notre bureau.',
        deu: 'Bitte schicken Sie mir morgen die Rechnung und sagen Sie mir wann die Bestellung zur Lieferung bereit ist.',
        arb: 'مرحبا يرجى إرسال الفاتورة غدا وأخبرني عندما يكون الطلب جاهزا للشحن إلى العنوان الذي اتفقنا عليه.',
        jpn: 'こんにちは、明日請求書を送っていただけますか。注文の準備ができましたら配送の日程についても教えてください。よろしくお願いいたします。',
        kor: '안녕하세요 내일 청구서를 보내주시고 주문이 배송 준비가 되면 알려주시기 바랍니다. 감사합니다.',
    };
    for (const [language, text] of Object.entries(samples)) {
        assert.equal(await detectLanguage(text), language);
    }
});

test('short, unsupported and ambiguous texts do not get assigned a supported language', async () => {
    await assert.rejects(detectLanguage('ok'), /uncertain-language/);
    await assert.rejects(detectLanguage(
        'Per favore manda la fattura domani e dimmi quando sara pronto il tuo ordine per la consegna.',
    ), /unsupported-language|uncertain-language/);
    await assert.rejects(detectLanguage(
        'Non é posible enviar o produto ata que confirme o enderezo de entrega. Estamos esperando a súa resposta para facer o pagamento e organizar o transporte.',
    ), /unsupported-language|uncertain-language/);
    await assert.rejects(detectLanguage(
        'Por favor envie a fatura amanhã e me avise quando o pedido estiver pronto para entrega no endereço que combinamos.',
    ), /uncertain-language/);
});
