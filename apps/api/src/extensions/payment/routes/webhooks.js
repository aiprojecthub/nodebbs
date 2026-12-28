/**
 * 支付渠道异步通知 Webhook 路由（独立 Fastify 封装域）
 * 关键：在此封装域内注册自定义 application/json parser，以保留原始请求体 rawBody，
 * 供微信支付 API v3 执行 SHA256WithRSA 报文验签。
 */
export default async function paymentWebhookRoutes(fastify) {
  fastify.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    req.rawBody = body;
    if (!body) {
      done(null, {});
      return;
    }
    try {
      done(null, JSON.parse(body));
    } catch (err) {
      done(err, undefined);
    }
  });

  // 支付宝异步通知（application/x-www-form-urlencoded）
  fastify.post(
    '/webhooks/alipay',
    {
      config: { skipOnlineTracking: true },
      schema: {
        tags: ['payment', 'webhook'],
        description: '支付宝异步支付结果通知',
      },
    },
    async (request, reply) => {
      try {
        const res = await fastify.payment.handleWebhook('alipay', {
          headers: request.headers,
          rawBody: typeof request.body === 'string' ? request.body : null,
          parsedBody: request.body,
        });
        return reply.code(res.statusCode).type(res.contentType).send(res.body);
      } catch (error) {
        fastify.log.error(error, '[支付 Webhook] 支付宝回调处理异常');
        return reply.code(500).type('text/plain; charset=utf-8').send('failure');
      }
    }
  );

  // 微信支付 API v3 异步通知（application/json + RawBody 验签 + AES-256-GCM 解密）
  fastify.post(
    '/webhooks/wechat',
    {
      config: { skipOnlineTracking: true },
      schema: {
        tags: ['payment', 'webhook'],
        description: '微信支付 API v3 异步支付/退款通知',
      },
    },
    async (request, reply) => {
      try {
        const res = await fastify.payment.handleWebhook('wechat', {
          headers: request.headers,
          rawBody: request.rawBody || '',
          parsedBody: request.body,
        });
        return reply.code(res.statusCode).type(res.contentType).send(res.body);
      } catch (error) {
        fastify.log.error(error, '[支付 Webhook] 微信支付回调处理异常');
        return reply.code(500).type('application/json').send({ code: 'FAIL', message: '服务器内部异常' });
      }
    }
  );
}
