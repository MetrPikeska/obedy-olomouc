"use server";

import { updateTag } from "next/cache";

/** Expire cached pages touched by a new review so the author sees it right away. */
export async function reviewCreated(restaurantId: number, restaurantSlug: string, dishSlug: string) {
  updateTag(`reviews:r:${restaurantId}`);
  updateTag(`score:${restaurantId}`);
  updateTag(`menu:${restaurantId}`);
  updateTag(`dish:${dishSlug}`);
  updateTag(`restaurant:${restaurantSlug}`);
  updateTag("restaurants");
}

/** Expire today's menu caches after a confirmed photo menu. */
export async function menuConfirmed(restaurantId: number, restaurantSlug: string) {
  updateTag(`menu:${restaurantId}`);
  updateTag(`restaurant:${restaurantSlug}`);
  updateTag("menus");
  updateTag("restaurants");
}
