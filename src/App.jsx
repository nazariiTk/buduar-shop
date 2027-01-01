import { Routes, Route, Navigate, Outlet } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import Header from './components/Header';
import Footer from './components/Footer';
import ScrollToTop from './components/ScrollToTop';
import Home from './pages/Home';
import Catalog from './pages/Catalog';
import Cart from './pages/Cart';
import Checkout from './pages/Checkout';
import ProductPage from './pages/ProductPage';
import Contacts from './pages/Contacts';
import Register from './pages/Register';
import Login from './pages/Login';
import Account from './pages/Account';
import AuthCallback from './pages/AuthCallback';
import AdminLayout from './pages/admin/AdminLayout';
import AdminOrders from './pages/admin/AdminOrders';
import AdminProducts from './pages/admin/AdminProducts';
import AdminCatalog from './pages/admin/AdminCatalog';
import AdminDictionaries from './pages/admin/AdminDictionaries';
import AdminCustomers from './pages/admin/AdminCustomers';
import AdminLogin from './pages/admin/AdminLogin';
import ProtectedRoute from './components/admin/ProtectedRoute';

function PublicLayout() {
  return (
    <div className="flex flex-col min-h-screen">
      <Header />
      <main className="flex-grow">
        <Outlet />
      </main>
      <Footer />
    </div>
  );
}

function App() {
  return (
    <>
      <Helmet>
        <title>БУДУАР — Бутик розкішної білизни · Трускавець</title>
        <meta name="description" content="Інтернет-магазин білизни, піжам, купальників та аксесуарів у Трускавці. 4 магазини в місті. Доставка по всій Україні." />
        <meta property="og:site_name" content="БУДУАР" />
        <meta property="og:locale" content="uk_UA" />
      </Helmet>
      <ScrollToTop />
      <Routes>
      {/* Public Routes with Header and Footer */}
      <Route element={<PublicLayout />}>
        <Route path="/" element={<Home />} />
        <Route path="/catalog" element={<Catalog />} />
        <Route path="/cart" element={<Cart />} />
        <Route path="/checkout" element={<Checkout />} />
        <Route path="/contacts" element={<Contacts />} />
        <Route path="/product/:slug" element={<ProductPage />} />
        <Route path="/register" element={<Register />} />
        <Route path="/login" element={<Login />} />
        <Route path="/account" element={<Account />} />
        <Route path="/auth/callback" element={<AuthCallback />} />
      </Route>
      
      {/* Admin Login */}
      <Route path="/admin/login" element={<AdminLogin />} />

      {/* Admin Routes */}
      <Route path="/admin" element={
        <ProtectedRoute>
          <AdminLayout />
        </ProtectedRoute>
      }>
        <Route index element={<Navigate to="/admin/orders" replace />} />
        <Route path="orders" element={<AdminOrders />} />
        <Route path="products" element={<AdminProducts />} />
        <Route path="catalog" element={<AdminCatalog />} />
        <Route path="dictionaries" element={<AdminDictionaries />} />
        <Route path="customers" element={<AdminCustomers />} />
      </Route>
    </Routes>
    </>
  );
}

export default App;
