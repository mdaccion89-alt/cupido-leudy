import { Link } from "@tanstack/react-router";

type LegalLinksProps = { className?: string };

export function LegalLinks({ className = "" }: LegalLinksProps) {
  return (
    <nav aria-label="Información legal" className={`flex flex-wrap justify-center gap-x-4 gap-y-2 text-xs text-muted-foreground ${className}`}>
      <Link to="/legal" search={{ doc: "terms" }} className="underline-offset-4 hover:text-foreground hover:underline">Términos de Uso</Link>
      <Link to="/legal" search={{ doc: "privacy" }} className="underline-offset-4 hover:text-foreground hover:underline">Política de Privacidad</Link>
      <Link to="/legal" search={{ doc: "age" }} className="underline-offset-4 hover:text-foreground hover:underline">Solo +18</Link>
      <Link to="/legal" search={{ doc: "ads" }} className="underline-offset-4 hover:text-foreground hover:underline">Anuncios y monedas</Link>
      <Link to="/legal" search={{ doc: "permissions" }} className="underline-offset-4 hover:text-foreground hover:underline">Permisos</Link>
    </nav>
  );
}
