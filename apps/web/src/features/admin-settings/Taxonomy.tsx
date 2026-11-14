import { useRef, useState, type FormEvent } from 'react';
import type { AdminArtist, AdminCategory } from '@wonwoo/shared';
import { ErrorLine, LoadState, Panel, useAction } from '../../components/admin/kit';
import { Badge, Button, Checkbox, ProgressBar, TextField, useToast } from '../../components/ui';
import {
  createArtist,
  createCategory,
  errorMessage,
  getArtists,
  getCategories,
  updateArtist,
  updateCategory,
  uploadPicture,
} from '../../lib/adminShop';
import { useAsync } from '../../lib/useAsync';

// Artists and categories (feature-spec §26): create, rename, reorder, deactivate. Nothing is deleted:
// an inactive artist or category leaves the shop but its products keep pointing at it.

function AddForm({ label, onAdd }: { label: string; onAdd: (name: string) => Promise<unknown> }) {
  const { busy, error, run } = useAction();
  const [name, setName] = useState('');
  return (
    <form
      className="mb-4 flex flex-wrap items-end gap-3"
      onSubmit={async (e: FormEvent) => {
        e.preventDefault();
        if (await run(() => onAdd(name.trim()))) setName('');
      }}
    >
      <div className="min-w-48 flex-1">
        <TextField
          id={`add-${label}`}
          label={`New ${label}`}
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={100}
        />
      </div>
      <Button type="submit" busy={busy}>
        Add {label}
      </Button>
      <div className="w-full">
        <ErrorLine message={error} />
      </div>
    </form>
  );
}

function ArtistRow({
  artist,
  onChanged,
  neighbours,
}: {
  artist: AdminArtist;
  onChanged: () => void;
  neighbours: { up?: AdminArtist; down?: AdminArtist };
}) {
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [name, setName] = useState(artist.name);
  const file = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [pictureError, setPictureError] = useState<string | null>(null);

  const patch = async (body: Parameters<typeof updateArtist>[1], message: string) => {
    if (await run(() => updateArtist(artist.id, body))) {
      toast(message);
      onChanged();
    }
  };
  // Reordering swaps the sort numbers of two neighbours (made distinct first when they tie).
  const move = async (other: AdminArtist | undefined, direction: -1 | 1) => {
    if (!other) return;
    const mine = artist.sort === other.sort ? other.sort + direction : other.sort;
    if (
      await run(async () => {
        await updateArtist(artist.id, { sort: mine });
        await updateArtist(other.id, { sort: artist.sort });
        return true;
      })
    )
      onChanged();
  };

  const upload = async (picture: File) => {
    setPictureError(null);
    if (!['image/jpeg', 'image/png'].includes(picture.type))
      return setPictureError('Use a JPG or PNG picture.');
    setProgress(0);
    try {
      await uploadPicture(
        `/admin/artists/${artist.id}/image-uploads`,
        picture,
        setProgress,
        (uploadId) => updateArtist(artist.id, { image_upload_id: uploadId }),
      );
      toast('Picture saved');
      onChanged();
    } catch (e) {
      setPictureError(errorMessage(e));
    } finally {
      setProgress(null);
      if (file.current) file.current.value = '';
    }
  };

  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      {artist.imageUrl ? (
        <img src={artist.imageUrl} alt="" className="size-12 rounded-full object-cover" />
      ) : (
        <span className="grid size-12 place-items-center rounded-full bg-page text-xs text-muted">
          none
        </span>
      )}
      <div className="min-w-40 flex-1">
        <TextField
          id={`an-${artist.id}`}
          label="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Move ${artist.name} up`}
          disabled={!neighbours.up || busy}
          onClick={() => move(neighbours.up, -1)}
        >
          ↑
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Move ${artist.name} down`}
          disabled={!neighbours.down || busy}
          onClick={() => move(neighbours.down, 1)}
        >
          ↓
        </Button>
      </div>
      <Checkbox
        label="Shown"
        checked={artist.isActive}
        onChange={(e) =>
          patch(
            { is_active: e.target.checked },
            e.target.checked ? 'Artist shown' : 'Artist hidden',
          )
        }
      />
      <Button
        size="sm"
        busy={busy}
        disabled={name.trim() === artist.name || !name.trim()}
        onClick={() => patch({ name: name.trim() }, 'Artist renamed')}
      >
        Save name
      </Button>
      <label className="text-sm font-bold text-primary hover:underline">
        <input
          ref={file}
          type="file"
          accept="image/jpeg,image/png"
          className="sr-only"
          disabled={progress !== null}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f);
          }}
        />
        {artist.imageUrl ? 'Change picture' : 'Add picture'}
      </label>
      {progress !== null && (
        <div className="w-full">
          <ProgressBar value={Math.round(progress * 100)} max={100} label="Uploading" />
        </div>
      )}
      <div className="w-full">
        <ErrorLine message={pictureError ?? error} />
      </div>
    </li>
  );
}

export function ArtistsTab() {
  const artists = useAsync(getArtists, 'artists');
  return (
    <Panel title="Artists">
      <AddForm
        label="artist"
        onAdd={async (name) => {
          await createArtist({ name });
          artists.reload();
        }}
      />
      <LoadState
        loading={artists.loading}
        error={artists.error}
        onRetry={artists.reload}
        ready={!!artists.data}
      >
        <ul className="divide-y divide-line">
          {artists.data?.map((a, i, all) => (
            <ArtistRow
              key={`${a.id}-${a.name}-${a.sort}-${a.isActive}-${a.imageUrl}`}
              artist={a}
              onChanged={artists.reload}
              neighbours={{ up: all[i - 1], down: all[i + 1] }}
            />
          ))}
        </ul>
      </LoadState>
    </Panel>
  );
}

function CategoryRow({
  category,
  onChanged,
  neighbours,
}: {
  category: AdminCategory;
  onChanged: () => void;
  neighbours: { up?: AdminCategory; down?: AdminCategory };
}) {
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [name, setName] = useState(category.name);
  const patch = async (body: Parameters<typeof updateCategory>[1], message: string) => {
    if (await run(() => updateCategory(category.id, body))) {
      toast(message);
      onChanged();
    }
  };
  const move = async (other: AdminCategory | undefined, direction: -1 | 1) => {
    if (!other) return;
    const mine = category.sort === other.sort ? other.sort + direction : other.sort;
    if (
      await run(async () => {
        await updateCategory(category.id, { sort: mine });
        await updateCategory(other.id, { sort: category.sort });
        return true;
      })
    )
      onChanged();
  };
  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <div className="min-w-40 flex-1">
        <TextField
          id={`cn-${category.id}`}
          label="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Move ${category.name} up`}
          disabled={!neighbours.up || busy}
          onClick={() => move(neighbours.up, -1)}
        >
          ↑
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Move ${category.name} down`}
          disabled={!neighbours.down || busy}
          onClick={() => move(neighbours.down, 1)}
        >
          ↓
        </Button>
      </div>
      <Checkbox
        label="Shown"
        checked={category.isActive}
        onChange={(e) =>
          patch(
            { is_active: e.target.checked },
            e.target.checked ? 'Category shown' : 'Category hidden',
          )
        }
      />
      <Button
        size="sm"
        busy={busy}
        disabled={name.trim() === category.name || !name.trim()}
        onClick={() => patch({ name: name.trim() }, 'Category renamed')}
      >
        Save name
      </Button>
      <div className="w-full">
        <ErrorLine message={error} />
      </div>
    </li>
  );
}

export function CategoriesTab() {
  const categories = useAsync(getCategories, 'categories');
  return (
    <Panel title="Categories">
      <p className="mb-3 text-sm text-muted">
        Categories make up the bar under the header. <Badge tone="grey">Hidden</Badge> ones leave
        the bar but their products stay.
      </p>
      <AddForm
        label="category"
        onAdd={async (name) => {
          await createCategory({ name });
          categories.reload();
        }}
      />
      <LoadState
        loading={categories.loading}
        error={categories.error}
        onRetry={categories.reload}
        ready={!!categories.data}
      >
        <ul className="divide-y divide-line">
          {categories.data?.map((c, i, all) => (
            <CategoryRow
              key={`${c.id}-${c.name}-${c.sort}-${c.isActive}`}
              category={c}
              onChanged={categories.reload}
              neighbours={{ up: all[i - 1], down: all[i + 1] }}
            />
          ))}
        </ul>
      </LoadState>
    </Panel>
  );
}
