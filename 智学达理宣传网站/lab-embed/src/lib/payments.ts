import { api } from './api';

export type Order = {
  outTradeNo: string;
  product: string;
  subject: string;
  amountCents: number;
  status: 'CREATED' | 'WAIT_BUYER_PAY' | 'PAID' | 'CLOSED' | 'REFUNDED';
  tradeNo: string | null;
  credited: boolean;
  createdAt: number;
  paidAt: number | null;
};

/** 同一个幂等键重复点不会多出一张订单；服务端还有没付的订单会直接复用它。 */
export async function createOrder(product: string, idempotencyKey: string) {
  return api<{ order: Order; paymentHtml: string | null }>('/payments/orders', { body: { product, idempotencyKey } });
}

export function newIdempotencyKey() {
  return typeof crypto?.randomUUID === 'function'
    ? crypto.randomUUID()
    : `k_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

/**
 * 把支付宝返回的自动提交表单换成浏览器真正能提交的表单，然后跳去收银台。
 * 用 DOMParser 读出 action 和字段，不执行里面的脚本。
 */
export function submitPaymentForm(html: string) {
  const source = new DOMParser().parseFromString(html, 'text/html').querySelector('form');
  if (!source) throw new Error('收银台表单解析失败，请重试');
  const form = document.createElement('form');
  form.method = source.getAttribute('method') || 'POST';
  form.action = source.getAttribute('action') || '';
  for (const input of source.querySelectorAll('input')) {
    const hidden = document.createElement('input');
    hidden.type = 'hidden';
    hidden.name = input.name;
    hidden.value = input.value;
    form.appendChild(hidden);
  }
  document.body.appendChild(form);
  form.submit();
}

export const yuan = (cents: number) => (cents / 100).toFixed(cents % 100 === 0 ? 0 : 2);
