import React from 'react';
import { Link } from 'react-router-dom';

export default function NotFoundPage() {
  return (
    <div className="mx-auto max-w-md py-20 text-center">
      <div className="text-5xl font-extrabold text-rose-500">404</div>
      <h1 className="mt-3 text-2xl font-bold text-white">Page not found</h1>
      <p className="mt-2 text-sm text-zinc-400">
        The concert or reservation page you requested does not exist.
      </p>
      <Link
        to="/"
        className="mt-6 inline-block rounded-xl bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-rose-500"
      >
        Back to Home
      </Link>
    </div>
  );
}
