"use client";

import { useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, KeyRound, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { copy, request, message } from "@/lib/client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "./ui/dialog";

interface KeyInfo {
  id: string;
  name: string;
  createdAt: string;
  uses: number;
  keyPreview: string;
  lastUsedAt?: string;
}
const subscribe = () => () => {};
export default function ApiKeysPanel() {
  const origin = useSyncExternalStore(
    subscribe,
    () => window.location.origin,
    () => "https://your-domain.example",
  );
  const sample =
    'curl -H "Authorization: Bearer $API_KEY" -F "file=@cover.png" -F "folder=blog" ' +
    origin +
    "/api/upload/direct";
  const qc = useQueryClient();
  const [value, setValue] = useState("");
  const [pending, setPending] = useState(false);
  const [revoke, setRevoke] = useState<KeyInfo | null>(null);
  const { data, isPending, isError } = useQuery({
    queryKey: ["keys"],
    queryFn: () => request<{ keys: KeyInfo[] }>("/api/apikeys"),
  });
  async function create(form: HTMLFormElement) {
    setPending(true);
    const name = new FormData(form).get("name");
    try {
      const result = await request<{ key: { key: string } }>("/api/apikeys", {
        name,
      });
      setValue(result.key.key);
      form.reset();
      void qc.invalidateQueries({ queryKey: ["keys"] });
    } catch (e) {
      message(e);
    } finally {
      setPending(false);
    }
  }
  async function remove() {
    if (!revoke) return;
    setPending(true);
    try {
      await request("/api/apikeys/" + revoke.id, undefined, "DELETE");
      setRevoke(null);
      toast.success("密钥已撤销");
      void qc.invalidateQueries({ queryKey: ["keys"] });
    } catch (e) {
      message(e);
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="preferences">
      <section className="panel">
        <h2>
          <KeyRound />
          创建上传密钥
        </h2>
        <p>每个应用使用独立密钥。完整密钥只在创建时显示一次。</p>
        <form
          className="new-key"
          onSubmit={(e) => {
            e.preventDefault();
            void create(e.currentTarget);
          }}
        >
          <input
            name="name"
            className="field"
            placeholder="例如，个人博客"
            aria-label="密钥名称"
            required
            maxLength={64}
          />
          <button className="primary" disabled={pending || !!value}>
            <Plus />
            创建密钥
          </button>
        </form>
        {value && (
          <div className="revealed">
            <b>请先保存新密钥</b>
            <code>{value}</code>
            <button className="secondary" onClick={() => copy(value)}>
              <Copy />
              复制
            </button>
            <button className="quiet" onClick={() => setValue("")}>
              已保存，关闭
            </button>
          </div>
        )}
      </section>
      <section className="panel">
        <h2>应用密钥</h2>
        {isPending ? (
          <p>正在加载…</p>
        ) : isError ? (
          <p className="error">无法加载密钥</p>
        ) : !data?.keys.length ? (
          <p>还没有动态密钥。通过环境变量配置的静态密钥不会列在这里。</p>
        ) : (
          data.keys.map((k) => (
            <div className="key-row" key={k.id}>
              <div>
                <b>{k.name}</b> <code>{k.keyPreview}</code>
                <small>
                  创建于 {new Date(k.createdAt).toLocaleDateString("zh-CN")}
                  　·　已上传 {k.uses} 次
                  {k.lastUsedAt
                    ? "　·　最近使用 " +
                      new Date(k.lastUsedAt).toLocaleString("zh-CN")
                    : ""}
                </small>
              </div>
              <button
                aria-label={"撤销 " + k.name}
                className="icon danger"
                onClick={() => setRevoke(k)}
              >
                <Trash2 />
              </button>
            </div>
          ))
        )}
      </section>
      <section className="panel">
        <h2>接入已有应用</h2>
        <p>
          通过 POST /api/upload/direct 提交 multipart/form-data。file
          必填，folder 和 tags 可选。
        </p>
        <pre>{sample}</pre>
        <button className="secondary" onClick={() => copy(sample)}>
          <Copy />
          复制完整示例
        </button>
      </section>
      <Dialog
        open={!!revoke}
        onOpenChange={(v) => {
          if (!v) setRevoke(null);
        }}
      >
        <DialogContent>
          <DialogTitle>撤销「{revoke?.name}」？</DialogTitle>
          <DialogDescription>
            使用这把密钥的应用将无法继续上传，现有图片不受影响。
          </DialogDescription>
          <div className="modal-actions">
            <button className="secondary" onClick={() => setRevoke(null)}>
              取消
            </button>
            <button
              className="primary destructive"
              disabled={pending}
              onClick={remove}
            >
              确认撤销
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
