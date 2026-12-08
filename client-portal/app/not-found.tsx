import Link from 'next/link';

export default function NotFound() {
  return <main className="standalone"><div className="panel">
    <h1>Страница не найдена</h1>
    <p><Link href="/">Вернуться в кабинет</Link></p>
  </div></main>;
}
