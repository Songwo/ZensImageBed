"use client";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Database, HardDrive, Images, KeyRound, RefreshCw } from "lucide-react";
import type { GalleryStats } from "@/types/gallery";
import { formatBytes } from "@/lib/utils";
import { request } from "@/lib/client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "./ui/dialog";
const labels = {
  images: "导入旧图片",
  order: "导入旧排序",
  keys: "导入旧 API 密钥",
};
type Kind = keyof typeof labels;
export default function Storage({ stats }: { stats?: GalleryStats }) {
  const [action, setAction] = useState<Kind | null>(null);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState("");
  const qc = useQueryClient();
  async function start() {
    if (!action) return;
    setAction(null);
    setBusy(true);
    let cursor: string | null = null;
    let total = 0,
      scanned = 0;
    try {
      do {
        const result: {
          imported: number;
          scanned?: number;
          nextCursor?: string;
        } = await request("/api/migrate", {
          kind: action,
          cursor: cursor || undefined,
        });
        total += result.imported;
        scanned += result.scanned || 0;
        cursor = result.nextCursor || null;
        setReport("已检查 " + scanned + " 项，本次写入 " + total + " 项");
      } while (cursor);
      setReport(
        labels[action] +
          "完成，本次写入 " +
          total +
          " 项" +
          (scanned ? "，共检查 " + scanned + " 项" : "") +
          (action === "keys"
            ? "。确认可用后，请妥善移除旧桶里的明文密钥并轮换可能外露的凭据。"
            : "。"),
      );
    } catch (e) {
      setReport(
        (e as Error).message + "。已完成的图片索引会保留，可以再次导入。",
      );
    } finally {
      await qc.invalidateQueries({ queryKey: ["gallery"] });
      void qc.invalidateQueries({ queryKey: ["keys"] });
      setBusy(false);
    }
  }
  return (
    <section className="preferences">
      <div className="panel">
        <h2>
          <HardDrive />
          存储概览
        </h2>
        {stats ? (
          <>
            <div className="stat-block">
              {[
                ["图库", stats.total + " 张"],
                ["近 24 小时", stats.today + " 张"],
                ["回收站", stats.trash + " 张"],
                ["已收录用量", formatBytes(stats.bytes)],
              ].map(([label, value]) => (
                <div key={label}>
                  <small>{label}</small>
                  <strong>{value}</strong>
                </div>
              ))}
            </div>
            <p>
              图片地址　{stats.publicDomain || "当前站点 /file/"}　·　
              {stats.directR2 ? "私有暂存桶直传" : "Worker 校验上传"}
            </p>
          </>
        ) : (
          <p>等待读取数据库…</p>
        )}
      </div>
      <div className="panel">
        <h2>
          <Database />
          从旧版迁移
        </h2>
        <p>
          先确认 IMAGES 已绑定原来的 R2 桶，R2_PUBLIC_DOMAIN
          与旧站一致。按下列顺序操作，导入图片时请保持本页打开。
        </p>
        <div className="migration-row">
          <Images />
          <div>
            <b>1　建立图片索引</b>
            <p>扫描支持的图片，保留原路径。已有记录会自动跳过。</p>
          </div>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => setAction("images")}
          >
            导入图片
          </button>
        </div>
        <div className="migration-row">
          <RefreshCw />
          <div>
            <b>2　恢复手动排序</b>
            <p>读取旧版 ORDER_KV 或 R2 排序文件，应用到已收录的图片。</p>
          </div>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => setAction("order")}
          >
            导入排序
          </button>
        </div>
        <div className="migration-row">
          <KeyRound />
          <div>
            <b>3　保留旧应用访问权限</b>
            <p>若旧密钥可能已外露，请先换新。导入时只保存不可逆摘要。</p>
          </div>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => setAction("keys")}
          >
            导入密钥
          </button>
        </div>
        <p role="status" className="migration-report">
          {busy ? "导入中… " : ""}
          {report}
        </p>
      </div>
      <Dialog
        open={!!action}
        onOpenChange={(v) => {
          if (!v) setAction(null);
        }}
      >
        <DialogContent>
          <DialogTitle>{action && labels[action]}</DialogTitle>
          <DialogDescription>
            {action === "keys"
              ? "仅在确认旧密钥未泄露时继续。导入后旧客户端可以继续上传，旧文件仍在原桶中，需要另行隔离清理。"
              : action === "order"
                ? "会重新应用旧版手动顺序，覆盖相关图片现在的排列。"
                : "请确认已绑定正确的原图桶。只写入 D1 索引，不会复制、移动或删除原图。"}
          </DialogDescription>
          <div className="modal-actions">
            <button className="secondary" onClick={() => setAction(null)}>
              取消
            </button>
            <button className="primary" onClick={start}>
              确认导入
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
