import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useApp, type User } from '../lib/store';
import { Say } from '../components/Mascot';
import { Spinner } from '../components/ui';
import { yuan, type Order } from '../lib/payments';

const day = (ms: number) => new Date(ms).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });

/** 支付宝付款后跳回这里。页面自己不做判断：结果以服务端向支付宝查到的为准。 */
export default function PayReturn() {
  const [params] = useSearchParams();
  const outTradeNo = params.get('out_trade_no') || '';
  const { user, setUser } = useApp();
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!outTradeNo) {
      setError('没有拿到订单号');
      return;
    }
    let alive = true;
    let tries = 0;
    const tick = async () => {
      try {
        const { order } = await api<{ order: Order }>(`/payments/orders/${encodeURIComponent(outTradeNo)}`);
        if (!alive) return;
        setOrder(order);
        if (order.status === 'PAID') {
          // 会员到账后刷新账户，页面上的「已开通」才和服务器一致。
          const { user } = await api<{ user: User | null }>('/me');
          if (alive) setUser(user);
          return;
        }
        if (order.status === 'CLOSED' || order.status === 'REFUNDED') return;
        // 支付宝还没出结果：再问几次，最多半分钟。
        if (++tries < 20) setTimeout(tick, 1500);
      } catch (e) {
        if (alive) setError((e as Error).message);
      }
    };
    void tick();
    return () => { alive = false; };
  }, [outTradeNo, setUser]);

  return (
    <div className="page" style={{ display: 'grid', justifyItems: 'center', gap: 20, paddingTop: 60 }}>
      {error ? (
        <>
          <Say mood="oops">{error}</Say>
          <Link to="/pricing" className="btn sun">回到价格页</Link>
        </>
      ) : !order ? (
        <>
          <Spinner />
          <p className="muted">正在向支付宝确认付款结果…</p>
        </>
      ) : order.status === 'PAID' ? (
        <>
          <Say mood="wow">支付成功，学生会员已开通。</Say>
          <div className="card" style={{ padding: 18, textAlign: 'center' }}>
            <p style={{ margin: 0 }}>{order.subject} · ¥{yuan(order.amountCents)}</p>
            {user?.planExpiresAt && <p className="muted" style={{ fontSize: 13, margin: '6px 0 0' }}>会员有效期至 {day(user.planExpiresAt)}</p>}
            {order.tradeNo && <p className="muted" style={{ fontSize: 13, margin: '6px 0 0' }}>支付宝交易号 {order.tradeNo}</p>}
          </div>
          <Link to="/lab" className="btn tomato lg">去学习</Link>
        </>
      ) : order.status === 'REFUNDED' ? (
        <>
          <Say mood="oops">这笔订单已经退款，会员也已撤回。</Say>
          <Link to="/pricing" className="btn sun">回到价格页</Link>
        </>
      ) : order.status === 'CLOSED' ? (
        <>
          <Say mood="oops">这笔订单已关闭，没有扣款。</Say>
          <Link to="/pricing" className="btn sun">回到价格页</Link>
        </>
      ) : (
        <>
          <Spinner />
          <p className="muted">支付宝还没确认付款，稍等几秒…</p>
          <Link to="/pricing" className="btn sm">先回去</Link>
        </>
      )}
    </div>
  );
}
