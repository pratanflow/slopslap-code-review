const nothing = () => {};
const router = { push: nothing, replace: nothing, refresh: nothing, back: nothing, forward: nothing, prefetch: nothing };
const parameters = new URLSearchParams();
const route = {};

// The same objects each time, as effects can depend on them.
export const useRouter = () => router;
export const usePathname = () => '/';
export const useSearchParams = () => parameters;
export const useParams = () => route;
export const redirect = (path: string) => {
  throw new Error(`Redirected to ${path}`);
};
export const notFound = () => {
  throw new Error('Not found');
};
