import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-md px-4 pt-[20vh]">
      <h1 className="text-lg font-semibold">No status page at this address</h1>
      <p className="mt-1 text-sm text-muted">Check the link, or ask the page owner whether it moved.</p>
      <Link href="/" className="mt-4 inline-block text-sm underline underline-offset-2">
        Go to Pulse
      </Link>
    </div>
  );
}
