"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useState } from "react";
import { AccountSummary, apiErrorMessage, getAccount, login, register } from "@/lib/api";
import { clearSession, saveSession, Session, useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

type Mode = "sign-in" | "create";

const inputClass =
  "mt-1.5 w-full border border-rule-strong bg-sheet px-3 py-2 text-ink placeholder:text-muted/70 focus:border-ink focus:outline-none";

function AuthForm() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("sign-in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (mode === "create" && password.length < 8) {
      setError("Use a password of at least 8 characters.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const session: Session =
        mode === "create" ? await register(name.trim(), email.trim(), password) : await login(email.trim(), password);
      saveSession(session);
      router.push("/history/");
    } catch (err) {
      setError(apiErrorMessage(err, mode === "create" ? "Couldn't create the account." : "Couldn't sign you in."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-12 md:grid-cols-[minmax(0,26rem)_1fr]">
      <form onSubmit={submit} className="sheet p-6 sm:p-8" noValidate>
        <div className="flex gap-6 border-b border-rule text-sm" role="tablist">
          {(["sign-in", "create"] as Mode[]).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={mode === value}
              onClick={() => {
                setMode(value);
                setError(null);
              }}
              className={cn(
                "-mb-px border-b-2 pb-2.5",
                mode === value ? "border-ink font-semibold text-ink" : "border-transparent text-ink-soft hover:text-ink"
              )}
            >
              {value === "sign-in" ? "Sign in" : "Create account"}
            </button>
          ))}
        </div>

        <div className="mt-6 space-y-4">
          {mode === "create" && (
            <label className="block text-sm text-ink-soft">
              Name
              <input
                className={inputClass}
                value={name}
                onChange={(event) => setName(event.target.value)}
                autoComplete="name"
                required
              />
            </label>
          )}
          <label className="block text-sm text-ink-soft">
            Email
            <input
              className={inputClass}
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              required
            />
          </label>
          <label className="block text-sm text-ink-soft">
            Password
            <input
              className={inputClass}
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete={mode === "create" ? "new-password" : "current-password"}
              minLength={8}
              required
            />
            {mode === "create" && <span className="mt-1 block text-xs text-muted">At least 8 characters.</span>}
          </label>
        </div>

        {error && (
          <p role="alert" className="mt-4 border-l-2 border-false pl-3 text-sm text-false">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy || !email || !password || (mode === "create" && !name.trim())}
          className="mt-6 w-full bg-ink px-6 py-2.5 text-sm font-semibold text-sheet hover:bg-ink-soft disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy ? "One moment…" : mode === "create" ? "Create account" : "Sign in"}
        </button>
      </form>

      <div className="max-w-md text-ink-soft">
        <div className="kicker border-b border-ink pb-2">Why sign in</div>
        <ul className="mt-4 space-y-3 text-[15px] leading-relaxed">
          <li>Your checks are saved to your own history, and only you can open them.</li>
          <li>Without an account you can still check claims. Those checks go into a shared public history.</li>
          <li>Passwords are stored as salted scrypt hashes. Sign-ins last seven days.</li>
        </ul>
      </div>
    </div>
  );
}

function AccountPanel({ session }: { session: Session }) {
  const [account, setAccount] = useState<AccountSummary | null>(null);

  useEffect(() => {
    getAccount().then(setAccount).catch(() => undefined);
  }, [session.token]);

  const joined = account?.created_at
    ? new Date(account.created_at).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })
    : null;

  return (
    <div className="sheet max-w-xl p-6 sm:p-8">
      <div className="kicker">Signed in as</div>
      <div className="mt-2 font-serif text-2xl text-ink">{session.user.name}</div>
      <div className="text-ink-soft">{session.user.email}</div>
      <dl className="mt-6 grid grid-cols-2 gap-4 border-t border-rule pt-4 text-sm">
        <div>
          <dt className="text-muted">Checks saved</dt>
          <dd className="mt-1 font-mono text-lg text-ink">{account ? account.check_count : "…"}</dd>
        </div>
        <div>
          <dt className="text-muted">Member since</dt>
          <dd className="mt-1 text-ink">{joined ?? "…"}</dd>
        </div>
      </dl>
      <div className="mt-6 flex flex-wrap gap-3">
        <Link href="/history/" className="bg-ink px-5 py-2 text-sm font-semibold text-sheet hover:bg-ink-soft">
          Your history
        </Link>
        <button
          type="button"
          onClick={clearSession}
          className="border border-rule-strong px-5 py-2 text-sm text-ink hover:border-ink"
        >
          Sign out
        </button>
      </div>
    </div>
  );
}

export default function AccountPage() {
  const session = useSession();
  return (
    <div>
      <h1 className="font-serif text-4xl text-ink">{session ? "Your account" : "Sign in"}</h1>
      <p className="mt-2 max-w-xl text-ink-soft">
        {session ? "Your checks are private to this account." : "Keep a private history of the claims you check."}
      </p>
      <div className="mt-8">{session ? <AccountPanel session={session} /> : <AuthForm />}</div>
    </div>
  );
}
