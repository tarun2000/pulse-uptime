import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-md px-4 pt-[20vh]">
      <p className="num text-xs text-muted">404</p>
      <h1 className="mt-1 text-lg font-semibold">This page doesn&apos;t exist</h1>
      <Link href="/monitors" className="mt-4 inline-block text-sm underline underline-offset-2">
        Go to your monitors
      </Link>
    </div>
  );
}
