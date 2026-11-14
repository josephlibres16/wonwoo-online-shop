import { useOutletContext } from 'react-router-dom';
import type { AdminPaymentStats } from '@wonwoo/shared';

/** What the admin layout hands its pages: the payment stats (also the sidebar badge). */
export interface AdminOutletContext {
  stats: AdminPaymentStats | undefined;
  reloadStats: () => void;
}

export const useAdminContext = () => useOutletContext<AdminOutletContext>();
