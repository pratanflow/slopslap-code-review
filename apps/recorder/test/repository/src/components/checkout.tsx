import { useState } from 'react';
import { track } from '@vendor/analytics';
import { formatPrice } from '@/price';
import './checkout.css';

export function Checkout({ total }: { total: number }) {
  const [message, setMessage] = useState('');
  async function pay() {
    track('pay');
    const response = await fetch('/api/pay', { method: 'POST', body: JSON.stringify({ total }) });
    setMessage(response.ok ? 'Paid' : 'Failed');
  }
  return (
    <main>
      <h2>Your order</h2>
      <p>Total: {formatPrice(total)}</p>
      <button onClick={pay}>Pay</button>
      <p>{message}</p>
    </main>
  );
}
