import { RouterProvider } from 'react-router-dom';
import Providers from './app/Providers.jsx';

export default function App({ store, router }) {
  return (
    <Providers store={store}>
      <RouterProvider router={router} />
    </Providers>
  );
}
