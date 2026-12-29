"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowUp,
  Database,
  FolderClosed,
  Heart,
  Images,
  KeyRound,
  LogOut,
  Menu,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { Brand, ThemeButton } from "./brand";
import { request, formats, type Format, message } from "@/lib/client";
import { formatBytes } from "@/lib/utils";
import type { GalleryStats, View } from "@/types/gallery";
import UploadPanel from "./upload-panel";
import GalleryPanel from "./gallery-panel";
import ApiKeysPanel from "./apikeys-panel";
import Storage from "./storage";

const views = {
  all: ["全部图片", Images],
  favorites: ["我的收藏", Heart],
  trash: ["回收站", Trash2],
  keys: ["API 密钥", KeyRound],
  storage: ["存储与迁移", Database],
} as const;
const listen = (callback: () => void) => {
  window.addEventListener("storage", callback);
  return () => window.removeEventListener("storage", callback);
};
function onScroll(change: () => void) {
  window.addEventListener("scroll", change, { passive: true });
  return () => window.removeEventListener("scroll", change);
}
function preferredFormat(): Format {
  try {
    const saved = localStorage.getItem("zens-format") as Format | null;
    if (saved && formats.includes(saved)) return saved;
  } catch {}
  return "Markdown";
}
export default function Workspace({
  initialView = "all",
  openUpload = false,
}: {
  initialView?: View;
  openUpload?: boolean;
}) {
  const [view, setView] = useState<View>(initialView);
  const [folder, setFolder] = useState("");
  const [search, setSearch] = useState("");
  const [tag, setTag] = useState("");
  const [menu, setMenu] = useState(false);
  const scrolled = useSyncExternalStore(
    onScroll,
    () => window.scrollY > 520,
    () => false,
  );
  const savedFormat = useSyncExternalStore(
    listen,
    preferredFormat,
    () => "Markdown" as Format,
  );
  const [currentFormat, setFormat] = useState<Format | null>(null);
  const format = currentFormat ?? savedFormat;
  const searchRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const {
    data: stats,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["gallery", "stats"],
    queryFn: () => request<GalleryStats>("/api/stats"),
    retry: 1,
  });
  const library = view === "all" || view === "favorites" || view === "trash";
  useEffect(() => {
    const hotkey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(false);
      if (
        e.key === "/" &&
        !(e.target as Element)?.closest("input,textarea,[role=dialog]")
      ) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    function pop() {
      setView(location.pathname === "/settings/apikeys" ? "keys" : "all");
      setFolder("");
      setSearch("");
      setTag("");
    }
    window.addEventListener("keydown", hotkey);
    window.addEventListener("popstate", pop);
    return () => {
      window.removeEventListener("keydown", hotkey);
      window.removeEventListener("popstate", pop);
    };
  }, []);
  function changeFormat(f: Format) {
    setFormat(f);
    try {
      localStorage.setItem("zens-format", f);
    } catch {}
  }
  function go(next: View, dir = "") {
    setMenu(false);
    setView(next);
    setFolder(dir);
    setTag("");
    setSearch("");
    const path = next === "keys" ? "/settings/apikeys" : "/gallery";
    if (location.pathname !== path) window.history.pushState(null, "", path);
    window.scrollTo(0, 0);
  }
  function nav(v: View, count?: number) {
    const [title, Icon] = views[v];
    return (
      <button
        key={v}
        className="nav-item"
        aria-current={view === v && !folder ? "page" : undefined}
        onClick={() => go(v)}
      >
        <Icon />
        {title}
        {count !== undefined && <span>{count}</span>}
      </button>
    );
  }
  async function logout() {
    try {
      await request("/api/auth/logout", {});
      location.replace("/login");
    } catch (e) {
      message(e);
    }
  }
  const selector = { format, changeFormat };
  return (
    <div className="workspace">
      {menu && (
        <button
          className="scrim"
          onClick={() => setMenu(false)}
          aria-label="关闭导航"
        />
      )}
      <aside className={"sidebar" + (menu ? " opened" : "")}>
        <div className="side-brand">
          <Brand />
          <button
            className="icon mobile"
            onClick={() => setMenu(false)}
            aria-label="关闭菜单"
          >
            <X />
          </button>
        </div>
        <nav aria-label="图库导航">
          <div className="nav-label">图库</div>
          {nav("all", stats?.total)}
          {nav("favorites", stats?.favorites)}
          {nav("trash", stats?.trash)}
          <div className="nav-label">文件夹</div>
          <div className="folder-list">
            {stats?.folders.map((f) => (
              <button
                key={f.name}
                className="nav-item"
                title={f.name}
                aria-current={folder === f.name ? "page" : undefined}
                onClick={() => go("all", f.name)}
              >
                <FolderClosed />
                <b>{f.name}</b>
                <span>{f.count}</span>
              </button>
            ))}
            {!stats?.folders.length && (
              <p className="folder-note">上传时填写目录即可创建</p>
            )}
          </div>
        </nav>
        <div className="sidebar-base">
          {nav("keys")}
          {nav("storage")}
          <div className="side-status">
            <span className="inline">
              <i className={isError ? "offline" : ""} />
              Cloudflare R2
            </span>
            <small>
              {isError
                ? "连接异常"
                : stats
                  ? formatBytes(stats.bytes)
                  : "连接中…"}
            </small>
          </div>
          <div className="account">
            <span className="avatar">Z</span>
            <span>管理员</span>
            <ThemeButton />
            <button
              className="icon"
              onClick={logout}
              aria-label="退出登录"
              title="退出登录"
            >
              <LogOut />
            </button>
          </div>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <button
            className="icon mobile"
            onClick={() => setMenu(true)}
            aria-label="打开菜单"
          >
            <Menu />
          </button>
          <h1 title={folder || views[view][0]}>{folder || views[view][0]}</h1>
          {library && (
            <div className="search-box">
              <Search />
              <input
                type="search"
                ref={searchRef}
                placeholder="搜索文件名、标签或目录"
                aria-label="搜索图片"
                maxLength={180}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <kbd>/</kbd>
            </div>
          )}
          <button className="primary" onClick={() => fileRef.current?.click()}>
            <Plus />
            上传图片
          </button>
        </header>
        <div className="main-inner">
          {isError && (
            <p className="warning">
              无法读取图库，请检查 D1 迁移和 R2 绑定。{" "}
              <button className="quiet" onClick={() => refetch()}>
                重试
              </button>
            </p>
          )}
          <div hidden={view !== "all"}>
            <UploadPanel
              {...selector}
              stats={stats}
              activeFolder={folder}
              initialOpen={openUpload}
              fileInput={fileRef}
              onFilesAdded={() => {
                if (view !== "all") go("all");
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
            />
          </div>
          {library && (
            <GalleryPanel
              {...selector}
              key={JSON.stringify([view, folder, tag])}
              stats={stats}
              view={view}
              folder={folder}
              tag={tag}
              setTag={setTag}
              search={search}
              clear={() => {
                setTag("");
                setSearch("");
              }}
              choose={() => fileRef.current?.click()}
            />
          )}
          {view === "keys" && <ApiKeysPanel />}
          {view === "storage" && <Storage stats={stats} />}
        </div>
        {scrolled && (
          <button
            className="mobile-up icon"
            aria-label="返回顶部"
            onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          >
            <ArrowUp />
          </button>
        )}
      </main>
    </div>
  );
}
