"use client";

export default function Error({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <div className="mx-auto max-w-md px-4 pt-[20vh]">
      <h1 className="text-lg font-semibold">Something broke on this page</h1>
      <p className="mt-1 text-sm text-muted">{error.message || "An unexpected error occurred."}</p>
      <button onClick={reset} className="mt-4 text-sm underline underline-offset-2">
        Try again
      </button>
    </div>
  );
}
