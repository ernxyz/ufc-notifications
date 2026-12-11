<script lang="ts">
  import { QueryClient, QueryClientProvider } from '@tanstack/svelte-query'
  import Home from './Home.svelte'

  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 5_000,
        refetchOnWindowFocus: true,
        refetchIntervalInBackground: false,
      },
    },
  })
</script>

<QueryClientProvider client={queryClient}>
  <Home />
</QueryClientProvider>
