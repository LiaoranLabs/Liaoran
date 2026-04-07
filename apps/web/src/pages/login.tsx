import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { signIn } from "@/lib/auth";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";

export default function LoginPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);

    const result = await signIn.email({ email, password });

    if (result.error) {
      setError(result.error.message ?? "Login failed");
      setLoading(false);
    } else {
      navigate("/projects");
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#08090a] px-4">
      <div className="w-full max-w-sm">
        {/* Logo */}
        <div className="mb-8 flex flex-col items-center">
          <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-[8px] bg-[#5e6ad2]">
            <span className="text-lg font-[590] text-white">L</span>
          </div>
          <h1 className="text-[24px] font-[510] tracking-[-0.29px] text-[#f7f8f8]">
            Sign in to Liaoran
          </h1>
          <p className="mt-1 text-[15px] text-[#8a8f98]">
            Enter your credentials to continue
          </p>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {error && (
            <div
              role="alert"
              className="rounded-[6px] border border-red-500/30 bg-red-500/10 px-3 py-2 text-[13px] text-red-400"
            >
              {error}
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="email" className="text-[13px] font-[510] text-[#d0d6e0]">Email</Label>
            <Input
              id="email"
              type="email"
              placeholder="admin@liaoran.local"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              required
              className="rounded-[6px] border-[rgba(255,255,255,0.08)] bg-[rgba(255,255,255,0.02)] text-[#f7f8f8] placeholder:text-[#62666d] focus:border-[#7170ff]/50 focus:ring-[#7170ff]/20"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="password" className="text-[13px] font-[510] text-[#d0d6e0]">Password</Label>
            <Input
              id="password"
              type="password"
              placeholder="Enter your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
              className="rounded-[6px] border-[rgba(255,255,255,0.08)] bg-[rgba(255,255,255,0.02)] text-[#f7f8f8] placeholder:text-[#62666d] focus:border-[#7170ff]/50 focus:ring-[#7170ff]/20"
            />
          </div>
          <Button type="submit" disabled={loading} className="mt-1 w-full">
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Signing in...
              </>
            ) : (
              "Sign in"
            )}
          </Button>
          {window.location.hostname === "localhost" && (
            <p className="text-center text-[12px] text-[#62666d]">
              Default: admin@liaoran.local / admin123
            </p>
          )}
        </form>
      </div>
    </div>
  );
}
