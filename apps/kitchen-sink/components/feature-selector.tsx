"use client";

import { useCallback } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  Settings2,
  ShieldCheck,
  Search,
  Globe,
  Network,
  ChevronDownIcon,
} from "lucide-react";
import type { z } from "zod";
import { featuresSchema } from "@/flows/chat-agent/shared/features-schema";

/** The `run` action's feature toggles, as the flow's schema parses them. */
export type Features = z.infer<typeof featuresSchema>;

/** The toggles a session starts with: the flow schema's own defaults. */
export const DEFAULT_FEATURES: Features = featuresSchema.parse(undefined);

interface FeatureOption {
  key: keyof Features;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}

const FEATURE_OPTIONS: FeatureOption[] = [
  {
    key: "search",
    label: "Search",
    description: "Search the web for information",
    icon: Search,
  },
  {
    key: "fetch",
    label: "Fetch",
    description: "Fetch and read the full content of web pages",
    icon: Globe,
  },
  {
    key: "crawl",
    label: "Crawl",
    description: "Crawl websites following links up to a specified depth",
    icon: Network,
  },
  {
    key: "biasCheck",
    label: "Bias Check",
    description: "Detect sycophancy and cognitive biases in responses",
    icon: ShieldCheck,
  },
];

interface FeatureSelectorProps {
  features: Features;
  onFeaturesChange: (features: Features) => void;
  disabled?: boolean;
}

export function FeatureSelector({
  features,
  onFeaturesChange,
  disabled,
}: FeatureSelectorProps) {
  const activeCount = Object.values(features).filter(Boolean).length;

  const handleToggle = useCallback(
    (key: keyof Features) => {
      onFeaturesChange({ ...features, [key]: !features[key] });
    },
    [features, onFeaturesChange],
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          className={cn(
            "gap-1.5 text-xs font-medium transition-colors",
            "hover:border-foreground/20",
            activeCount > 0 && "border-foreground/40",
          )}
        >
          <Settings2
            className={cn(
              "size-3.5",
              activeCount > 0
                ? "text-foreground"
                : "text-muted-foreground",
            )}
          />
          <span className="hidden sm:inline">
            {activeCount > 0 ? `Features (${activeCount})` : "Features"}
          </span>
          <ChevronDownIcon className="size-3 opacity-50" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
          Features
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {FEATURE_OPTIONS.map((option) => {
          const Icon = option.icon;
          const isActive = features[option.key];

          return (
            <DropdownMenuItem
              key={option.key}
              onSelect={(e) => {
                e.preventDefault();
                handleToggle(option.key);
              }}
              className="flex cursor-pointer items-start gap-3 rounded-md px-3 py-2.5"
            >
              <Icon
                className={cn(
                  "mt-0.5 size-4 shrink-0 transition-colors",
                  isActive ? "text-foreground" : "text-muted-foreground/40",
                )}
              />
              <div className="flex flex-col gap-0.5">
                <span
                  className={cn(
                    "text-sm font-medium leading-none transition-colors",
                    isActive ? "text-foreground" : "text-muted-foreground",
                  )}
                >
                  {option.label}
                </span>
                <span className="text-xs leading-snug text-muted-foreground">
                  {option.description}
                </span>
              </div>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
