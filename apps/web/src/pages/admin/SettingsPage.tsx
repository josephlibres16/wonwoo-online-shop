import { PageHeader, PillTabs, useQueryState } from '../../components/admin/kit';
import { useAuth } from '../../features/auth/context';
import { BankAccountsTab, CouriersTab } from '../../features/admin-settings/Accounts';
import { BannersTab, PagesTab } from '../../features/admin-settings/Content';
import { ShopSettingsTab } from '../../features/admin-settings/ShopSettings';
import { StaffTab } from '../../features/admin-settings/StaffTab';
import { ArtistsTab, CategoriesTab } from '../../features/admin-settings/Taxonomy';

// Content and settings (feature-spec §26). Staff manage artists and categories; everything else here
// is owner-only (the API refuses staff on those routes too). The tab lives in the URL.

type Tab = 'artists' | 'categories' | 'shop' | 'bank' | 'couriers' | 'banners' | 'pages' | 'staff';

const STAFF_TABS: { value: Tab; label: string }[] = [
  { value: 'artists', label: 'Artists' },
  { value: 'categories', label: 'Categories' },
];
const OWNER_TABS: { value: Tab; label: string }[] = [
  { value: 'shop', label: 'Shop settings' },
  { value: 'bank', label: 'Bank accounts' },
  { value: 'couriers', label: 'Couriers' },
  { value: 'banners', label: 'Banners' },
  { value: 'pages', label: 'Info pages' },
  { value: 'staff', label: 'Staff' },
];

export function SettingsPage() {
  const { profile } = useAuth();
  const isOwner = profile?.role === 'owner';
  const tabs = isOwner ? [...OWNER_TABS, ...STAFF_TABS] : STAFF_TABS;
  const { params, update } = useQueryState();
  const tab = tabs.find((t) => t.value === params.get('tab'))?.value ?? tabs[0]!.value;

  return (
    <>
      <PageHeader
        title="Settings"
        subtitle={
          isOwner ? 'Shop settings, payment details, content and staff.' : 'Artists and categories.'
        }
      />
      <div className="mb-4">
        <PillTabs
          label="Settings section"
          value={tab}
          onChange={(t) => update({ tab: t })}
          tabs={tabs}
        />
      </div>
      {tab === 'artists' && <ArtistsTab />}
      {tab === 'categories' && <CategoriesTab />}
      {isOwner && tab === 'shop' && <ShopSettingsTab />}
      {isOwner && tab === 'bank' && <BankAccountsTab />}
      {isOwner && tab === 'couriers' && <CouriersTab />}
      {isOwner && tab === 'banners' && <BannersTab />}
      {isOwner && tab === 'pages' && <PagesTab />}
      {isOwner && tab === 'staff' && <StaffTab />}
    </>
  );
}
