import type { Metadata } from 'next';
import './portal.css';

export const metadata: Metadata = {
  title: 'ВПК · Личный кабинет',
  description: 'Услуги, документы и поддержка ВПК',
};

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ru"><body>{children}</body></html>;
}
