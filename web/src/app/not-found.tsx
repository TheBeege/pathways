import type { Metadata } from "next";
import Link from "next/link";
import { Container } from "@/components/ui";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <Container className="max-w-xl py-24 text-center">
      <h1 className="text-3xl font-semibold tracking-tight">Not found</h1>
      <p className="mt-3 text-muted">That page doesn&apos;t exist, or the item was removed in a data update.</p>
      <Link href="/" className="link mt-6 inline-block">
        Back to the start
      </Link>
    </Container>
  );
}
