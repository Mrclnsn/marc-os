import { Navigate, useParams } from 'react-router';

/** /aangifte/:year → the first step of that year. The year overview itself lives at /aangifte. */
export function AangifteRedirect() {
  const { year } = useParams();
  return <Navigate to={`/aangifte/${year}/voorinvullen`} replace />;
}
