export interface NavCategory {
  label: string;
  to: string;
}

// Placeholder list until phase 5 loads categories from the database (feature-spec: categories are
// editable, so the shop can add Concert MD, Plush & Figures and so on). The routes are defined in phase 5.
export const defaultCategories: NavCategory[] = [
  { label: 'Pre-orders', to: '/catalog?type=preorder' },
  { label: 'On-hand', to: '/catalog?type=onhand' },
  { label: 'Albums', to: '/catalog?category=albums' },
  { label: 'Lightsticks', to: '/catalog?category=lightsticks' },
  { label: 'Photocards & POB', to: '/catalog?category=photocards-pob' },
  { label: "Season's Greetings", to: '/catalog?category=seasons-greetings' },
];

// Static info pages arrive with the CMS pages in phase 9; the links are stable already.
export const quickLinks: NavCategory[] = [
  { label: 'Track order', to: '/account' },
  { label: 'How to pay', to: '/pages/how-to-pay' },
  { label: 'Help', to: '/pages/faqs' },
];
