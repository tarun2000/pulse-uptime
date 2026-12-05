"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { loginSchema, signupSchema } from "@pulse/shared";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { ApiError, api } from "@/lib/api";

const DEMO = { email: "demo@pulse.dev", password: "demo1234" };

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const [values, setValues] = useState({ name: "", email: "", password: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // /login?demo=1 (the landing page's "Open the live dashboard") signs straight into the demo.
  const autoDemo = useRef(false);
  useEffect(() => {
    if (mode !== "login" || autoDemo.current || params.get("demo") !== "1") return;
    autoDemo.current = true;
    const demo = { name: "", email: DEMO.email, password: DEMO.password };
    setValues(demo);
    void submit(new Event("submit") as unknown as FormEvent, demo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, params]);

  const set = (k: keyof typeof values) => (e: React.ChangeEvent<HTMLInputElement>) => setValues((v) => ({ ...v, [k]: e.target.value }));

  async function submit(e: FormEvent, override?: typeof values) {
    e.preventDefault();
    const input = override ?? values;
    setFormError(null);
    const schema = mode === "login" ? loginSchema : signupSchema;
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setErrors({});
    setPending(true);
    try {
      await api(mode === "login" ? "/auth/login" : "/auth/signup", { method: "POST", body: parsed.data });
      qc.clear();
      const next = params.get("next");
      router.replace(next && next.startsWith("/") && !next.startsWith("//") ? next : "/monitors");
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fields);
        setFormError(err.message);
      } else setFormError("Can't reach the server. Check that the API is running.");
      setPending(false);
    }
  }

  return (
    <div>
      <h1 className="text-lg font-semibold tracking-[-0.01em]">{mode === "login" ? "Sign in to Pulse" : "Create your account"}</h1>
      <p className="mt-1 text-sm text-muted">
        {mode === "login" ? (
          <>
            New here?{" "}
            <Link href="/signup" className="text-fg underline underline-offset-2">
              Create an account
            </Link>
          </>
        ) : (
          <>
            Already have one?{" "}
            <Link href="/login" className="text-fg underline underline-offset-2">
              Sign in
            </Link>
          </>
        )}
      </p>

      <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
        {mode === "signup" && (
          <Field label="Name" htmlFor="name" error={errors.name}>
            <Input id="name" autoComplete="name" value={values.name} onChange={set("name")} aria-invalid={!!errors.name} autoFocus />
          </Field>
        )}
        <Field label="Email" htmlFor="email" error={errors.email}>
          <Input id="email" type="email" autoComplete="email" value={values.email} onChange={set("email")} aria-invalid={!!errors.email} autoFocus={mode === "login"} />
        </Field>
        <Field label="Password" htmlFor="password" error={errors.password} hint={mode === "signup" ? "At least 8 characters." : undefined}>
          <Input
            id="password"
            type="password"
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            value={values.password}
            onChange={set("password")}
            aria-invalid={!!errors.password}
          />
        </Field>
        {formError && (
          <p role="alert" className="rounded border border-down/30 bg-down/5 px-3 py-2 text-sm text-down">
            {formError}
          </p>
        )}
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={pending}>
          {mode === "login" ? "Sign in" : "Create account"}
        </Button>
      </form>

      {mode === "login" && (
        <div className="mt-6 rounded border border-line px-3 py-2.5 text-xs text-muted">
          Exploring? Sign in to the seeded demo account with 8 monitors and 90 days of history.
          <button
            type="button"
            className="mt-2 block font-medium text-fg underline underline-offset-2"
            onClick={(e) => {
              const demo = { name: "", email: DEMO.email, password: DEMO.password };
              setValues(demo);
              void submit(e as unknown as FormEvent, demo);
            }}
          >
            Use the demo account
          </button>
        </div>
      )}
    </div>
  );
}
