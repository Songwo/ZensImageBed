"use client";

import { FormEvent, useState } from "react";
import { ArrowRight, Eye, EyeOff, LockKeyhole } from "lucide-react";
import { Brand, ThemeButton } from "@/components/brand";
import { request } from "@/lib/client";

export default function Login() {
  const [show, setShow] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    setError("");
    const password = new FormData(e.currentTarget).get("password");
    try {
      await request("/api/auth/login", { password });
      const dest = new URLSearchParams(location.search).get("from") || "";
      location.replace(
        ["/upload", "/gallery", "/settings/apikeys"].includes(dest)
          ? dest
          : "/gallery",
      );
    } catch (e) {
      setError((e as Error).message);
      setPending(false);
    }
  }
  return (
    <main className="login-page">
      <header>
        <Brand />
        <ThemeButton />
      </header>
      <div className="login-wrap">
        <div className="login-art" aria-hidden="true" />
        <form className="login-form" onSubmit={submit}>
          <div className="lock-icon">
            <LockKeyhole />
          </div>
          <h1>欢迎回来</h1>
          <p className="muted">登录 ZensImage，继续管理你的图库。</p>
          <label htmlFor="password">访问密码</label>
          <div className="password-field">
            <input
              id="password"
              type={show ? "text" : "password"}
              placeholder="请输入管理员密码"
              name="password"
              autoComplete="current-password"
              required
              maxLength={1024}
            />
            <button
              className="icon"
              type="button"
              onClick={() => setShow(!show)}
              aria-label={show ? "隐藏密码" : "显示密码"}
            >
              {show ? <EyeOff /> : <Eye />}
            </button>
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="primary" disabled={pending}>
            {pending ? "正在验证…" : "进入图库"} <ArrowRight />
          </button>
        </form>
      </div>
      <footer>个人图库　·　ZensImage 2.0</footer>
    </main>
  );
}
