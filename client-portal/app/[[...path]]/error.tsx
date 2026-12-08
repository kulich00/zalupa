'use client';

export default function ErrorPage({ reset }: { reset: () => void }) {
  return <main className="standalone"><div className="panel">
    <h1>Не удалось загрузить кабинет</h1>
    <button className="button" onClick={reset}>Повторить</button>
  </div></main>;
}
