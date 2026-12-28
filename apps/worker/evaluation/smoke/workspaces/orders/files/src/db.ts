interface Orders {
  delete(id: string): Promise<void>;
  find(id: string): Promise<{ userId: string } | null>;
}

export declare const db: { orders: Orders };
