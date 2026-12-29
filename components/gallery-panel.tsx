"use client";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
} from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  CheckSquare,
  Copy,
  FolderInput,
  Heart,
  ImageOff,
  LayoutGrid,
  List,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { copy, link, message, request, type Format } from "@/lib/client";
import { formatBytes } from "@/lib/utils";
import type {
  GalleryPage,
  GalleryStats,
  ImageItem,
  View,
} from "@/types/gallery";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "./ui/dialog";
import Viewer from "./viewer";
import { FormatSelector } from "./formats";

interface Props {
  view: View;
  folder: string;
  search: string;
  tag: string;
  setTag: (t: string) => void;
  stats?: GalleryStats;
  format: Format;
  changeFormat: (f: Format) => void;
  clear: () => void;
  choose: () => void;
}
const dateLabel = (date: string) => {
  const d = new Date(date),
    now = new Date();
  if (d.toDateString() === now.toDateString()) return "今天";
  now.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return "昨天";
  return d.toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
};
function thumb(item: ImageItem, enabled?: boolean) {
  if (!enabled) return item.url;
  return (
    new URL(item.url).origin +
    "/cdn-cgi/image/width=520,quality=82,format=auto/" +
    item.url
  );
}
export default function GalleryPanel({
  view,
  folder,
  search,
  tag,
  setTag,
  stats,
  format,
  changeFormat,
  clear,
  choose,
}: Props) {
  const [term, setTerm] = useState(search);
  const [grid, setGrid] = useState(true);
  const [height, setHeight] = useState(188);
  const [selection, setSelection] = useState<string[]>([]);
  const [preview, setPreview] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string[]>([]);
  const [moving, setMoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const more = useRef<HTMLDivElement>(null);
  const trash = view === "trash";
  useEffect(() => {
    const timer = setTimeout(() => {
      setTerm(search.trim());
      setSelection([]);
      setPreview(null);
    }, 270);
    return () => clearTimeout(timer);
  }, [search]);
  const {
    data,
    isPending,
    isError,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    refetch,
    isFetching,
  } = useInfiniteQuery({
    queryKey: ["gallery", "images", view, folder, tag, term],
    queryFn: ({ pageParam, signal }) => {
      const p = new URLSearchParams({ view, limit: "24" });
      if (term) p.set("search", term);
      if (folder) p.set("folder", folder);
      if (tag) p.set("tag", tag);
      if (pageParam) p.set("cursor", pageParam);
      return request<GalleryPage>("/api/images?" + p, undefined, "GET", signal);
    },
    initialPageParam: "",
    getNextPageParam: (p) => p.nextCursor || undefined,
    retry: 1,
  });
  const items = data?.pages.flatMap((p) => p.items) || [];
  const selected = items.filter((i) => selection.includes(i.key));
  const groups = new Map<string, ImageItem[]>();
  for (const item of items) {
    const date = dateLabel(item.uploadedAt);
    if (!groups.has(date)) groups.set(date, []);
    groups.get(date)!.push(item);
  }
  useEffect(() => {
    const node = more.current;
    if (!node || !hasNextPage || isError || isFetching) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) void fetchNextPage();
      },
      { rootMargin: "260px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [fetchNextPage, hasNextPage, isFetching, isError]);
  function toggle(key: string) {
    setSelection((prev) =>
      prev.includes(key)
        ? prev.filter((k) => k !== key)
        : prev.length < 100
          ? [...prev, key]
          : prev,
    );
    if (selection.length >= 100 && !selection.includes(key))
      toast.info("一次最多选择 100 张图片");
  }
  async function act(
    data: Record<string, unknown>,
    path = "/api/images",
    method = "PATCH",
  ) {
    if (busy) return;
    setBusy(true);
    try {
      await request(path, data, method);
      if ("trash" in data || "folder" in data || path.endsWith("/delete")) {
        setSelection([]);
        setPreview(null);
        setMoving(false);
        setConfirm([]);
      }
      await qc.invalidateQueries({ queryKey: ["gallery"] });
      toast.success(
        path.endsWith("/delete")
          ? "已永久删除"
          : data.trash
            ? "已放入回收站"
            : data.trash === false
              ? "已恢复"
              : "已保存",
      );
    } catch (err) {
      message(err);
      void qc.invalidateQueries({ queryKey: ["gallery"] });
    } finally {
      setBusy(false);
    }
  }
  const copyItems = (batch: ImageItem[]) =>
    copy(batch.map((i) => link(i, format)).join("\n"));
  const canSort = !term && !tag && !folder && view === "all" && !busy;
  function reorder(e: DragEvent, rows: ImageItem[], target: string) {
    if (!canSort) return;
    e.preventDefault();
    const key = e.dataTransfer.getData("application/x-zens-image");
    if (!key || key === target) return;
    const from = rows.map((i) => i.key);
    if (!from.includes(key)) {
      toast.info("请在同一天内拖动图片");
      return;
    }
    const to = from.slice();
    to.splice(from.indexOf(key), 1);
    to.splice(from.indexOf(target), 0, key);
    void act({ from, to }, "/api/images/order");
  }
  const viewed = items.find((i) => i.key === preview);
  return (
    <section className="gallery" aria-label="图库">
      <div className="toolbar">
        <div className="inline">
          <select
            aria-label="按标签筛选"
            value={tag}
            onChange={(e) => setTag(e.target.value)}
          >
            <option value="">全部标签</option>
            {stats?.tags.map((t) => (
              <option key={t.name} value={t.name}>
                {t.name} ({t.count})
              </option>
            ))}
          </select>
          <button
            className="icon"
            title="刷新"
            aria-label="刷新图库"
            onClick={() => void refetch()}
          >
            <RefreshCw className={isFetching ? "spin" : ""} />
          </button>
        </div>
        <div className="inline toolbar-right">
          <label className="range-control" title="调整缩略图大小">
            <input
              aria-label="缩略图大小"
              type="range"
              min={112}
              max={302}
              value={height}
              disabled={!grid}
              onChange={(e) => setHeight(+e.target.value)}
            />
          </label>
          <div className="segmented">
            <button
              aria-label="网格"
              aria-pressed={grid}
              onClick={() => setGrid(true)}
            >
              <LayoutGrid />
            </button>
            <button
              aria-label="列表"
              aria-pressed={!grid}
              onClick={() => setGrid(false)}
            >
              <List />
            </button>
          </div>
          <button
            className="secondary"
            disabled={!items.length}
            onClick={() =>
              setSelection(
                selection.length ? [] : items.slice(0, 100).map((i) => i.key),
              )
            }
          >
            <CheckSquare />
            {selection.length
              ? "取消选择"
              : items.length > 100
                ? "选前 100 张"
                : "全选"}
          </button>
        </div>
      </div>
      {trash && (
        <p className="warning">
          回收站里的图片仍占存储。使用直连 R2
          的自定义图片域名时，原外链可能仍可访问。
        </p>
      )}
      {isPending ? (
        <div className="skeleton">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <i key={i} />
          ))}
        </div>
      ) : isError ? (
        <div className="empty">
          <ImageOff />
          <h3>图库加载失败</h3>
          <button className="secondary" onClick={() => refetch()}>
            重新加载
          </button>
        </div>
      ) : null}
      {!items.length && !isPending && !isError && (
        <div className="empty">
          <div className="empty-art">
            <span />
            <span />
            <span />
          </div>
          <h3>
            {term || tag
              ? "没有找到匹配的图片"
              : trash
                ? "回收站是空的"
                : view === "favorites"
                  ? "还没有收藏"
                  : "从第一张图片开始"}
          </h3>
          {term || tag ? (
            <button className="secondary" onClick={clear}>
              清除筛选
            </button>
          ) : view === "all" ? (
            <>
              <p>上传的图片会按日期排在这里。</p>
              <button className="secondary" onClick={choose}>
                选择图片
              </button>
            </>
          ) : view === "favorites" ? (
            <p>点亮图片上的爱心，方便下次找到它。</p>
          ) : null}
        </div>
      )}
      {Array.from(groups.entries()).map(([date, rows]) => (
        <section key={date} className="date-group">
          <h2>
            {date}
            <small>{rows.length} 张</small>
          </h2>
          <div
            className={grid ? "photo-grid" : "photo-list"}
            style={{ "--tile": height + "px" } as CSSProperties}
          >
            {rows.map((i) => {
              const ratio =
                i.width && i.height
                  ? Math.max(0.68, Math.min(2.1, i.width / i.height))
                  : 1.32;
              const chosen = selection.includes(i.key);
              return (
                <article
                  className={"photo" + (chosen ? " chosen" : "")}
                  key={i.key}
                  style={{ "--ratio": ratio } as CSSProperties}
                  draggable={canSort}
                  onDragStart={(e) =>
                    e.dataTransfer.setData("application/x-zens-image", i.key)
                  }
                  onDragOver={(e) => {
                    if (
                      e.dataTransfer.types.includes("application/x-zens-image")
                    )
                      e.preventDefault();
                  }}
                  onDrop={(e) => reorder(e, rows, i.key)}
                >
                  <button
                    className="open-photo"
                    onClick={() =>
                      selection.length ? toggle(i.key) : setPreview(i.key)
                    }
                    aria-label={"预览 " + i.filename}
                  >
                    <img
                      draggable={false}
                      src={
                        trash
                          ? "/api/preview?key=" + encodeURIComponent(i.key)
                          : thumb(i, stats?.transform)
                      }
                      alt={i.filename}
                      loading="lazy"
                      onError={(e) => {
                        const img = e.currentTarget;
                        if (
                          img.src !== i.url &&
                          !trash &&
                          !img.dataset.failed
                        ) {
                          img.dataset.failed = "1";
                          img.src = i.url;
                        } else if (!img.src.endsWith("/zens.svg"))
                          img.src = "/zens.svg";
                      }}
                    />
                    <span className="photo-name">
                      <b>{i.filename}</b>
                      <small>
                        {formatBytes(i.size)}
                        {i.folder ? " · " + i.folder : ""}
                      </small>
                    </span>
                  </button>
                  <button
                    className="pick"
                    aria-label={"选择 " + i.filename}
                    aria-pressed={chosen}
                    onClick={() => toggle(i.key)}
                  >
                    {chosen && <Check />}
                  </button>
                  <div className="photo-tools">
                    {trash ? (
                      <button
                        title="恢复"
                        aria-label="恢复图片"
                        onClick={() => act({ keys: [i.key], trash: false })}
                      >
                        <RotateCcw />
                      </button>
                    ) : (
                      <>
                        <button
                          title={i.favorite ? "取消收藏" : "收藏"}
                          className={i.favorite ? "liked" : ""}
                          aria-label={i.favorite ? "取消收藏" : "收藏"}
                          onClick={() =>
                            act({ keys: [i.key], favorite: !i.favorite })
                          }
                        >
                          <Heart fill={i.favorite ? "currentColor" : "none"} />
                        </button>
                        <button
                          aria-label={"复制 " + format}
                          title={"复制 " + format}
                          onClick={() => copyItems([i])}
                        >
                          <Copy />
                        </button>
                      </>
                    )}
                    {!grid && (
                      <button
                        aria-label="删除图片"
                        onClick={() => setConfirm([i.key])}
                      >
                        <Trash2 />
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ))}
      <div ref={more} className="loading-more">
        {isFetchingNextPage ? (
          <LoaderCircle className="spin" />
        ) : hasNextPage ? (
          <button className="quiet" onClick={() => fetchNextPage()}>
            加载更多
          </button>
        ) : !!items.length && !isError ? (
          "共 " + items.length + " 张图片"
        ) : (
          ""
        )}
      </div>
      {!!selected.length && (
        <div className="selection">
          <button
            className="icon"
            onClick={() => setSelection([])}
            aria-label="取消选择"
          >
            <X />
          </button>
          <b>{selected.length} 张</b>
          {trash ? (
            <button
              className="secondary"
              onClick={() => act({ keys: selection, trash: false })}
            >
              <RotateCcw />
              恢复
            </button>
          ) : (
            <>
              <FormatSelector value={format} change={changeFormat} />
              <button className="primary" onClick={() => copyItems(selected)}>
                <Copy />
                复制链接
              </button>
              <button
                className="icon"
                onClick={() => setMoving(true)}
                aria-label="移动目录"
                title="移动目录"
              >
                <FolderInput />
              </button>
            </>
          )}
          <button
            className="danger icon"
            title={trash ? "永久删除" : "放入回收站"}
            aria-label="删除选中图片"
            onClick={() => setConfirm(selection)}
          >
            <Trash2 />
          </button>
        </div>
      )}
      {viewed && (
        <Viewer
          key={viewed.key}
          item={viewed}
          items={items}
          format={format}
          changeFormat={changeFormat}
          open={setPreview}
          save={act}
          remove={() => setConfirm([viewed.key])}
        />
      )}
      <Dialog
        open={!!confirm.length}
        onOpenChange={(v) => {
          if (!v) setConfirm([]);
        }}
      >
        <DialogContent>
          <DialogTitle>
            {trash ? "永久删除" : "移入回收站"} {confirm.length} 张图片？
          </DialogTitle>
          <DialogDescription>
            {trash
              ? "原始文件会从 R2 删除，已经发布的链接将失效。该操作无法撤销。"
              : "之后可以在回收站恢复。通过本站访问的链接会暂时失效，直连 R2 的链接可能仍可使用。"}
          </DialogDescription>
          <div className="modal-actions">
            <button className="secondary" onClick={() => setConfirm([])}>
              取消
            </button>
            <button
              className="primary destructive"
              disabled={busy}
              onClick={() =>
                trash
                  ? act({ keys: confirm }, "/api/images/delete", "POST")
                  : act({ keys: confirm, trash: true })
              }
            >
              {trash ? "永久删除" : "移入回收站"}
            </button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={moving} onOpenChange={setMoving}>
        <DialogContent>
          <DialogTitle>调整保存目录</DialogTitle>
          <DialogDescription>
            只更新图库分类，原图片链接不变。留空即移回根目录。
          </DialogDescription>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void act({
                keys: selection,
                folder: new FormData(e.currentTarget).get("folder"),
              });
            }}
          >
            <input
              className="field"
              name="folder"
              list="known-folders"
              aria-label="新目录"
              placeholder="根目录"
            />
            <div className="modal-actions">
              <button disabled={busy} className="primary">
                确认移动
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
