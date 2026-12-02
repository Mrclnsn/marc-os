import { Navigate, Route, Routes } from 'react-router';
import { Shell } from './components/Shell';
import { UNAUTHORIZED_EVENT } from './lib/api';
import { useEffect } from 'react';
import { Overstap } from './pages/Overstap';
import { AangifteRedirect } from './pages/aangifte/AangifteRedirect';
import { Documenten } from './pages/aangifte/Documenten';
import { Jaren } from './pages/aangifte/Jaren';
import { Historie } from './pages/aangifte/Historie';
import { Voorinvullen } from './pages/aangifte/Voorinvullen';
import { Invoer } from './pages/aangifte/Invoer';
import { Onderneming } from './pages/aangifte/Onderneming';
import { Rapport } from './pages/aangifte/Rapport';
import { ZelfInvullen } from './pages/aangifte/ZelfInvullen';
import { VasteLasten } from './pages/VasteLasten';
import { Spaardoelen } from './pages/Spaardoelen';
import { TerugTeVragen } from './pages/TerugTeVragen';
import { Tegoeden } from './pages/Tegoeden';
import { Vermogen } from './pages/Vermogen';
import { Beoordelen } from './pages/Beoordelen';
import { Bankkoppelingen } from './pages/Bankkoppelingen';
import { Budgetten } from './pages/Budgetten';
import { Instellingen } from './pages/Instellingen';
import { Meldingen } from './pages/Meldingen';
import { Regels } from './pages/Regels';
import { Rekening, Rekeningen } from './pages/Rekeningen';
import { Overzicht } from './pages/Overzicht';
import { Startlijst } from './pages/Startlijst';
import { Transacties } from './pages/Transacties';

/** Geld privé: de schermen van het vroegere Huishoudboekje, binnen de sessie van Marc OS. */
export function App() {
  // Sessie verlopen: terug naar het inlogscherm van Marc OS, daarna weer hierheen.
  useEffect(() => {
    const go = () => window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname)}`);
    window.addEventListener(UNAUTHORIZED_EVENT, go);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, go);
  }, []);

  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Overzicht />} />
        <Route path="rekeningen" element={<Rekeningen />} />
        <Route path="rekeningen/:id" element={<Rekening />} />
        <Route path="transacties" element={<Transacties />} />
        <Route path="beoordelen" element={<Beoordelen />} />
        <Route path="beoordelen/startlijst" element={<Startlijst />} />
        <Route path="budgetten" element={<Budgetten />} />
        <Route path="regels" element={<Regels />} />
        <Route path="meldingen" element={<Meldingen />} />
        <Route path="bankkoppelingen" element={<Bankkoppelingen />} />
        <Route path="instellingen" element={<Instellingen />} />
        <Route path="aangifte" element={<Jaren />} />
        <Route path="aangifte/:year" element={<AangifteRedirect />} />
        <Route path="aangifte/:year/voorinvullen" element={<Voorinvullen />} />
        <Route path="aangifte/:year/invoer" element={<Invoer />} />
        <Route path="aangifte/:year/documenten" element={<Documenten />} />
        <Route path="aangifte/:year/historie" element={<Historie />} />
        <Route path="aangifte/:year/rapport" element={<Rapport />} />
        <Route path="aangifte/:year/onderneming" element={<Onderneming />} />
        <Route path="aangifte/:year/zelf-invullen" element={<ZelfInvullen />} />
        <Route path="vaste-lasten" element={<VasteLasten />} />
        <Route path="spaardoelen" element={<Spaardoelen />} />
        <Route path="terug-te-vragen" element={<TerugTeVragen />} />
        <Route path="tegoeden" element={<Tegoeden />} />
        <Route path="vermogen" element={<Vermogen />} />
        <Route path="overstap" element={<Overstap />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
