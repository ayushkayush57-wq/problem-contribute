import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { PrincipalType } from './session';

const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('./AuthProvider', () => ({ useAuth: () => auth.value }));
import { RequireAuth } from './guards';

const setup = (a: Record<string, unknown>, types: PrincipalType[], permission?: string) => {
  auth.value = a;
  render(<MemoryRouter initialEntries={['/secret']}><Routes>
    <Route element={<RequireAuth types={types} permission={permission} />}><Route path="/secret" element={<p>secret page</p>} /></Route>
    <Route path="/admin/login" element={<p>admin login</p>} /><Route path="/login" element={<p>customer login</p>} />
  </Routes></MemoryRouter>);
};
describe('RequireAuth', () => {
  it('sends anonymous users to the matching login', () => { setup({ status: 'anonymous', principal: null }, ['STAFF']); expect(screen.getByText('admin login')).toBeInTheDocument(); });
  it('sends the wrong principal type to login rather than showing the page', () => { setup({ status: 'authenticated', principal: { type: 'CUSTOMER' } }, ['STAFF']); expect(screen.getByText('admin login')).toBeInTheDocument(); });
  it('shows Forbidden when the permission is missing', () => { setup({ status: 'authenticated', principal: { type: 'STAFF' }, staff: {}, can: () => false }, ['STAFF'], 'x:y'); expect(screen.getByRole('alert')).toHaveTextContent(/don’t have access/); });
  it('renders the page when allowed', () => { setup({ status: 'authenticated', principal: { type: 'STAFF' }, staff: {}, can: () => true }, ['STAFF'], 'x:y'); expect(screen.getByText('secret page')).toBeInTheDocument(); });
});
