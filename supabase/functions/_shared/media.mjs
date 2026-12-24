// Where published recordings and pictures live. To use a different service, add
// it here, allow its name in media_assets.provider, and set MEDIA_PROVIDER.
// Files already published stay with the service that holds them.
//
// Each provider takes the admin Supabase client and offers:
//   put(ref, blob, type) -> the public https address
//   remove(ref)          -> deletes it; fine if it is already gone

// Browsers and delivery servers may keep a copy for this long after a deletion.
const CACHE_SECONDS = '60';

export const PROVIDERS = {
  supabase(admin) {
    const bucket = admin.storage.from('published-media');
    return {
      async put(ref, blob, type) {
        const { error } = await bucket.upload(ref, blob, { contentType: type, cacheControl: CACHE_SECONDS, upsert: true });
        if (error) throw new Error('could not store the public copy');
        return bucket.getPublicUrl(ref).data.publicUrl;
      },
      async remove(ref) {
        const { error } = await bucket.remove([ref]);
        if (error) throw new Error('could not delete the public copy');
      },
    };
  },
};

/** Name of the provider used for new files. */
export function currentProvider(env) {
  const name = env('MEDIA_PROVIDER') || 'supabase';
  if (!Object.hasOwn(PROVIDERS, name)) throw new Error('unknown MEDIA_PROVIDER');
  return name;
}
