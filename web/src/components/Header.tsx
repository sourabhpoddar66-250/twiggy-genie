import {
  Compass,
  LogOut,
  MapPin,
  Sparkles,
  UserCircle,
  Users,
  UtensilsCrossed,
} from "lucide-react";
import type { UserProfile } from "../types";

interface Props {
  user: UserProfile;
  llmEngine: string;
  onOpenExplore: () => void;
  onOpenProfile: () => void;
  onOpenGroup: () => void;
  onLogout: () => void;
}

function formatLocationLabel(user: UserProfile): string {
  const parts = (user.address || "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    return parts.slice(-2).join(", ");
  }
  return user.city;
}

export function Header({
  user,
  llmEngine,
  onOpenExplore,
  onOpenProfile,
  onOpenGroup,
  onLogout,
}: Props) {
  return (
    <header className="h-16 bg-white/95 backdrop-blur border-b border-[#ece6dd] px-4 lg:px-6 flex items-center justify-between gap-3 shrink-0 z-10">
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-orange-500 to-orange-600 flex items-center justify-center shadow-sm shrink-0">
          <UtensilsCrossed className="w-5 h-5 text-white" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-bold text-base tracking-tight text-[#1f1a17] truncate">
              Twiggy Genie
            </span>
            <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-orange-50 text-orange-700 border border-orange-200">
              <Sparkles className="w-2.5 h-2.5" />
              MCP {llmEngine === "deterministic-mcp" ? "Demo" : "Live"}
            </span>
          </div>
          <div className="hidden md:flex items-center gap-1.5 text-[11px] text-stone-500 truncate">
            <MapPin className="w-3 h-3 text-orange-500 shrink-0" />
            <span className="truncate">{formatLocationLabel(user)}</span>
          </div>
        </div>
      </div>

      {/* Actions */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onOpenExplore}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-[#f4efe8] hover:bg-[#e9e1d6] text-[#1f1a17] transition cursor-pointer"
        >
          <Compass className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Explore</span>
        </button>
        <button
          type="button"
          onClick={onOpenGroup}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-[#f4efe8] hover:bg-[#e9e1d6] text-[#1f1a17] transition cursor-pointer"
        >
          <Users className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Group</span>
        </button>
        <button
          type="button"
          onClick={onOpenProfile}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-[#f4efe8] hover:bg-[#e9e1d6] text-[#1f1a17] transition cursor-pointer"
          title="Profile & MCP Connection"
        >
          <UserCircle className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{user.name.split(" ")[0]}</span>
        </button>
        <button
          type="button"
          onClick={onLogout}
          className="p-1.5 rounded-xl text-stone-400 hover:text-stone-700 hover:bg-stone-100 transition cursor-pointer"
          title="Sign out"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
}
