import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { AdminBanner, InfoPage } from '@wonwoo/shared';
import { ErrorLine, LoadState, Panel, useAction } from '../../components/admin/kit';
import {
  Badge,
  Button,
  Checkbox,
  ProgressBar,
  TextAreaField,
  TextField,
  useToast,
} from '../../components/ui';
import {
  createBanner,
  errorMessage,
  getBanners,
  getPages,
  savePage,
  updateBanner,
  uploadPicture,
} from '../../lib/adminShop';
import { useAsync } from '../../lib/useAsync';

// Homepage banners and the info pages (feature-spec §26, owner only).

function BannerRow({ banner, onChanged }: { banner: AdminBanner; onChanged: () => void }) {
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [link, setLink] = useState(banner.linkUrl ?? '');
  const [alt, setAlt] = useState(banner.alt ?? '');
  const [sort, setSort] = useState(String(banner.sort));
  const [active, setActive] = useState(banner.isActive);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const sortNumber = Number(sort);
    if (!Number.isInteger(sortNumber)) return;
    if (
      await run(() =>
        updateBanner(banner.id, {
          link_url: link.trim() || null,
          alt: alt.trim() || null,
          sort: sortNumber,
          is_active: active,
        }),
      )
    ) {
      toast('Banner saved');
      onChanged();
    }
  };
  return (
    <li className="py-4">
      <div className="flex flex-col gap-3 sm:flex-row">
        {banner.imageUrl && (
          <img
            src={banner.imageUrl}
            alt={banner.alt ?? ''}
            className="h-24 w-full rounded-lg object-cover sm:w-56"
          />
        )}
        <form onSubmit={submit} className="grid flex-1 gap-3 sm:grid-cols-2">
          <TextField
            id={`bn-link-${banner.id}`}
            label="Link"
            placeholder="/catalog?type=preorder"
            value={link}
            onChange={(e) => setLink(e.target.value)}
          />
          <TextField
            id={`bn-alt-${banner.id}`}
            label="Picture description"
            value={alt}
            onChange={(e) => setAlt(e.target.value)}
          />
          <TextField
            id={`bn-sort-${banner.id}`}
            label="Order"
            inputMode="numeric"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            hint="Lowest first."
          />
          <Checkbox
            label="Shown on the home page"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
            className="self-center"
          />
          <div className="space-y-2 sm:col-span-2">
            <ErrorLine message={error} />
            <Button type="submit" size="sm" busy={busy}>
              Save banner
            </Button>
          </div>
        </form>
      </div>
    </li>
  );
}

export function BannersTab() {
  const banners = useAsync(getBanners, 'banners');
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const upload = async (picture: File) => {
    setError(null);
    if (!['image/jpeg', 'image/png'].includes(picture.type))
      return setError('Use a JPG or PNG picture.');
    setProgress(0);
    try {
      await uploadPicture('/admin/banners/image-uploads', picture, setProgress, (uploadId) =>
        createBanner({ image_upload_id: uploadId, sort: (banners.data?.length ?? 0) + 1 }),
      );
      toast('Banner added');
      banners.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setProgress(null);
      if (file.current) file.current.value = '';
    }
  };

  return (
    <Panel title="Homepage banners">
      <LoadState
        loading={banners.loading}
        error={banners.error}
        onRetry={banners.reload}
        ready={!!banners.data}
      >
        {banners.data?.length === 0 && <p className="text-sm text-muted">No banners yet.</p>}
        <ul className="divide-y divide-line">
          {banners.data?.map((b) => (
            <BannerRow
              key={`${b.id}-${b.linkUrl}-${b.alt}-${b.sort}-${b.isActive}`}
              banner={b}
              onChanged={banners.reload}
            />
          ))}
        </ul>
      </LoadState>
      <div className="mt-4 space-y-3 border-t border-line pt-4">
        <label className="block">
          <span className="mb-1 block text-sm font-semibold">
            Add a banner (JPG or PNG, wide, up to 10 MB)
          </span>
          <input
            ref={file}
            type="file"
            accept="image/jpeg,image/png"
            disabled={progress !== null}
            className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-primary file:px-4 file:py-2 file:font-bold file:text-white"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
            }}
          />
        </label>
        {progress !== null && (
          <ProgressBar value={Math.round(progress * 100)} max={100} label="Uploading" />
        )}
        <ErrorLine message={error} />
      </div>
    </Panel>
  );
}

function PageEditor({ page, onSaved }: { page: InfoPage; onSaved: () => void }) {
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [title, setTitle] = useState(page.title);
  const [body, setBody] = useState(page.bodyMd);
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await run(() => savePage(page.slug, { title: title.trim(), body_md: body }))) {
          toast(`${title.trim()} saved`);
          onSaved();
        }
      }}
    >
      <TextField
        id={`pg-title-${page.slug}`}
        label="Title"
        required
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        maxLength={100}
      />
      <TextAreaField
        id={`pg-body-${page.slug}`}
        label="Text"
        className="min-h-56 font-mono text-sm"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        hint="Markdown: # Heading, **bold**, - list items, [link](https://…). Blank line between paragraphs."
      />
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" busy={busy}>
          Save page
        </Button>
        <Link
          to={`/pages/${page.slug}`}
          target="_blank"
          className="text-sm font-bold text-primary hover:underline"
        >
          View on the shop
        </Link>
      </div>
      <ErrorLine message={error} />
    </form>
  );
}

export function PagesTab() {
  const pages = useAsync(getPages, 'pages');
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Panel title="Info pages">
      <LoadState
        loading={pages.loading}
        error={pages.error}
        onRetry={pages.reload}
        ready={!!pages.data}
      >
        <ul className="divide-y divide-line">
          {pages.data?.map((p) => (
            <li key={p.slug} className="py-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold">
                  {p.title} <Badge tone="grey">/pages/{p.slug}</Badge>
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setOpen(open === p.slug ? null : p.slug)}
                >
                  {open === p.slug ? 'Close' : 'Edit'}
                </Button>
              </div>
              {open === p.slug && (
                <div className="mt-3 border-t border-line pt-3">
                  <PageEditor
                    key={`${p.slug}-${p.title}-${p.bodyMd.length}`}
                    page={p}
                    onSaved={pages.reload}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      </LoadState>
    </Panel>
  );
}
