/** `?edit=<id>` opens that row's edit form; when it closes, go back to where the tap came from. */
import { computed } from "vue";
import { useRoute, useRouter } from "vue-router";

export const NET_WORTH_PATH = "/financial-health/net-worth";

export function useEditFromQuery() {
  const route = useRoute();
  const router = useRouter();
  const editId = computed(() => (typeof route.query.edit === "string" ? route.query.edit : undefined));

  function editClosed() {
    if (route.query.from !== "net-worth") {
      void router.replace({ path: route.path });
      return;
    }
    const back: unknown = router.options.history.state.back;
    if (typeof back === "string" && back.startsWith(NET_WORTH_PATH)) router.back();
    else void router.replace(NET_WORTH_PATH);
  }

  return { editId, editClosed };
}
