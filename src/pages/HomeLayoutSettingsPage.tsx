import type { User } from "@supabase/supabase-js";
import HomePage from "./HomePage";

type HomeLayoutSettingsPageProps = {
  user: User | null;
};

const HomeLayoutSettingsPage = ({
  user,
}: HomeLayoutSettingsPageProps) => (
  <HomePage user={user} mode="settings" />
);

export default HomeLayoutSettingsPage;
