import { redirect } from 'next/navigation';

export default function AllOrdersPage() {
  redirect('/orders/status');
}
