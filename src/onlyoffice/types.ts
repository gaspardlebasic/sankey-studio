import type { Cellule, FormulePreservee, Modele, NodeKind } from "../shared/modele-excel";

export interface NoeudExcel {
  id: string | null;
  name: string;
  column: number;
  title: string;
  order: number;
  lane: number;
  kind: NodeKind;
  filiere: string;
  color: string | null;
  parentId: string | null;
  parentName: string;
  /** Nombre d'acteurs (texture en pois) ; 0 = aucune. */
  acteurs: number;
}

export interface LienExcel {
  sourceId: string | null;
  targetId: string | null;
  sourceName: string;
  targetName: string;
  value: number;
  unit: string;
  /** Année de la valeur ; absente quand la ligne vaut pour toutes les années. */
  annee?: string;
  /** La case « Valeur du flux » est VIDE : le lien porte une inconnue. */
  inconnue?: boolean;
  bio: number;
  /** Ordre de passage dans les colonnes traversées ; absent = automatique. */
  passage?: number;
}

export interface ColonnesManquantes {
  noeuds: string[];
  liens: string[];
}

export interface DonneesExcel {
  nodes: NoeudExcel[];
  links: LienExcel[];
  hasLane?: boolean;
  hasKind?: boolean;
  hasActeurs?: boolean;
  hasParent?: boolean;
  hasAnnee?: boolean;
  hasBio?: boolean;
  hasPassage?: boolean;
  sheetName?: string;
  colonnesManquantes?: ColonnesManquantes;
}

export interface ResultatAjoutColonnes {
  ok: boolean;
  message?: string;
  colonnesAjoutees?: ColonnesManquantes;
}

export interface OptionsEcriture {
  save?: boolean;
}

export interface ResultatEcriture {
  ok: boolean;
  remplissage?: {
    ecrasementFormule?: boolean;
    valeurEcrasee?: boolean;
  };
  error?: string;
}

export interface Initialisation {
  ok: boolean;
  statut: "cree" | "deja_la" | "feuille_non_vide" | "erreur";
  message?: string;
}

/** Types pour l'environnement ONLYOFFICE Plugin SDK. */
declare global {
  interface Window {
    Asc?: {
      plugin?: {
        init?: () => void;
        button?: (id: number) => void;
        callCommand?: (
          func: () => any,
          isClose?: boolean,
          isAnimate?: boolean,
          callback?: (returnValue: any) => void
        ) => void;
        executeMethod?: (methodName: string, args?: any[], callback?: (ret: any) => void) => void;
        executeCommand?: (command: string, params?: string) => void;
        attachEvent?: (event: string, fn: (...args: any[]) => void) => void;
        detachEvent?: (event: string) => void;
        info?: Record<string, any>;
      };
      scope?: Record<string, any>;
    };
  }
}
