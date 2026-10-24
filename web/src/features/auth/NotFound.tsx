import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
export default function NotFound() {
  return <div className="mx-auto max-w-md py-28 text-center"><p className="text-sm font-bold text-brand">404</p><h1 className="mt-2 text-3xl font-extrabold">Page not found</h1><p className="mt-2 text-muted">The page you’re looking for doesn’t exist or has moved.</p><Button asChild className="mt-6"><Link to="/">Back to home</Link></Button></div>;
}
