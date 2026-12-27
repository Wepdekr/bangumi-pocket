import { displayText } from "./text";
import { useEffect, useState } from "react";
import { ArrowUpRight, LoaderCircle, RefreshCw, Star } from "lucide-react";
import { communityPage, communityPath } from "./community-api";
import type {
  CommunityCursor,
  CommunityItem,
  CommunityKind,
  CommunityPage,
  SubjectComment,
  SubjectReview,
} from "./community-api";
import { imageUrl } from "./images";

export default function CommentsTab({
  id,
  openWebsite,
}: {
  id: number;
  openWebsite: (url: string) => void;
}) {
  const [kind, setKind] = useState<CommunityKind>("comments");
  return (
    <section className="community-tab" aria-label="作品评论">
      <div className="section-heading">
        <h2>听听大家怎么说</h2>
        <button
          className="text-button"
          onClick={() =>
            openWebsite(`https://bgm.tv${communityPath(id, kind)}`)
          }
        >
          原站 <ArrowUpRight size={14} />
        </button>
      </div>
      <p className="account-hint">以下内容可能包含剧透。</p>
      <div
        className="chips community-switch"
        role="group"
        aria-label="评论类型"
      >
        <button
          className={kind === "comments" ? "active" : ""}
          aria-pressed={kind === "comments"}
          onClick={() => setKind("comments")}
        >
          短评
        </button>
        <button
          className={kind === "reviews" ? "active" : ""}
          aria-pressed={kind === "reviews"}
          onClick={() => setKind("reviews")}
        >
          长评
        </button>
      </div>
      <CommentFeed
        key={`${id}:${kind}`}
        id={id}
        kind={kind}
        openWebsite={openWebsite}
      />
    </section>
  );
}
function CommentFeed({
  id,
  kind,
  openWebsite,
}: {
  id: number;
  kind: CommunityKind;
  openWebsite: (url: string) => void;
}) {
  const [items, setItems] = useState<CommunityItem[]>([]);
  const [page, setPage] = useState<CommunityPage>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [retryPage, setRetryPage] = useState<CommunityCursor>();
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    setBusy(true);
    setError("");
    setRetryPage(undefined);
    communityPage(id, kind)
      .then((page) => {
        if (!active) return;
        setItems(page.data);
        setPage(page);
      })
      .catch((error) => {
        if (active)
          setError(
            error instanceof Error ? error.message : "评论加载失败，请重试。",
          );
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [id, kind, version]);
  async function more(cursor: CommunityCursor) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const page = await communityPage(id, kind, cursor);
      setItems((old) => [
        ...new Map([...old, ...page.data].map((row) => [row.id, row])).values(),
      ]);
      setPage(page);
    } catch (error) {
      setRetryPage(cursor);
      setError(
        error instanceof Error ? error.message : "评论加载失败，请重试。",
      );
    } finally {
      setBusy(false);
    }
  }
  const date = (time: number) =>
    time ? new Date(time * 1000).toLocaleDateString("zh-CN") : "";
  return (
    <div className="community-feed" aria-busy={busy}>
      <div className="community-count">
        <span>
          {busy && !items.length
            ? "正在读取…"
            : page?.total != null
              ? `共 ${page.total.toLocaleString()} 条${kind === "comments" ? "短评" : "长评"}`
              : page?.source === "web"
                ? "来自原站"
                : ""}
        </span>
        <button
          aria-label="刷新评论"
          disabled={busy}
          onClick={() => setVersion((v) => v + 1)}
        >
          <RefreshCw size={15} />
        </button>
      </div>
      {items.map((row) => {
        const comment = row as SubjectComment,
          review = row as SubjectReview;
        return (
          <article className="community-card" key={row.id}>
            <header>
              <img
                src={imageUrl(row.user.avatar?.medium)}
                alt=""
                loading="lazy"
                onError={(event) => {
                  event.currentTarget.style.visibility = "hidden";
                }}
              />
              <div>
                <strong>
                  {page?.source === "web"
                    ? row.user.nickname || row.user.username
                    : displayText(row.user.nickname || row.user.username)}
                </strong>
                <small>
                  {date(
                    kind === "comments"
                      ? comment.updatedAt
                      : review.entry.createdAt,
                  )}
                </small>
              </div>
              {kind === "comments" && comment.rate > 0 && (
                <span className="community-rating">
                  <Star size={13} fill="currentColor" />
                  {comment.rate} / 10
                </span>
              )}
            </header>
            {kind === "comments" ? (
              <p className="community-content">
                {page?.source === "web"
                  ? comment.comment
                  : displayText(comment.comment)}
              </p>
            ) : (
              <>
                <h3>
                  {page?.source === "web"
                    ? review.entry.title
                    : displayText(review.entry.title)}
                </h3>
                <p className="community-content">
                  {(page?.source === "web"
                    ? review.entry.summary
                    : displayText(review.entry.summary)) ||
                    "这篇长评暂无摘要。"}
                </p>
                <button
                  className="text-button"
                  onClick={() =>
                    openWebsite(`https://bgm.tv/blog/${review.entry.id}`)
                  }
                >
                  阅读全文 <ArrowUpRight size={14} />
                  <small>{review.entry.replies} 条回复</small>
                </button>
              </>
            )}
          </article>
        );
      })}
      {busy && (
        <p className="community-loading" role="status">
          <LoaderCircle className="spin" size={18} />
          正在加载评论…
        </p>
      )}
      {error && (
        <div className="inline-error" role="alert">
          {error}
          <button
            className="text-button"
            disabled={busy}
            onClick={() =>
              retryPage ? void more(retryPage) : setVersion((v) => v + 1)
            }
          >
            重试
          </button>
        </div>
      )}
      {!busy && !error && page && !items.length && (
        <p className="community-empty">
          暂时还没有{kind === "comments" ? "短评" : "长评"}。
        </p>
      )}
      {page?.next && !error && (
        <button
          className="load-more"
          disabled={busy}
          onClick={() => page.next && void more(page.next)}
        >
          加载更多{kind === "comments" ? "短评" : "长评"}
        </button>
      )}
    </div>
  );
}
