import { Navigate, Route, Routes } from "react-router-dom";
import { I18nProvider } from "./lib/i18n";
import { HomePage } from "./pages/HomePage";
import { SetupPage } from "./pages/SetupPage";
import { LoginPage } from "./pages/LoginPage";
import { KioskPage } from "./pages/KioskPage";
import { FamilyPage } from "./pages/FamilyPage";
import { AdminPage } from "./pages/AdminPage";

export default function App() {
  return (
    <I18nProvider>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/setup" element={<SetupPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/kiosk" element={<KioskPage />} />
        <Route path="/family" element={<FamilyPage />} />
        <Route path="/admin" element={<AdminPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </I18nProvider>
  );
}
