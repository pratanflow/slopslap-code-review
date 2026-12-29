import type { Metadata } from 'next';
import { AddRepository } from '@/components/add-repository';

export const metadata: Metadata = { title: 'Add repository · Slopslap' };

export default function AddRepositoryPage() {
  return <AddRepository />;
}
