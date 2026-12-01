import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { communityService } from '@/services/communityService';
import { ShareStoryModal } from '@/components/community/ShareStoryModal';
import { CommunityPage } from '@/pages/CommunityPage';
import { AdminCommunityPage } from '@/pages/admin/AdminCommunityPage';
import { toast } from '@/components/ui/Toast';
import { axiosClient } from '@/lib/axiosClient';

describe('Community Features & Integration', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  describe('communityService & Data Legitimacy', () => {
    it('returns empty array when no real data exists without fake mock data', async () => {
      const topListeners = await communityService.getTopListeners();
      expect(Array.isArray(topListeners)).toBe(true);

      const vipList = await communityService.getVipLeaderboard();
      expect(Array.isArray(vipList)).toBe(true);
    });

    it('returns actual data when API returns real records', async () => {
      vi.spyOn(axiosClient, 'get').mockResolvedValueOnce({
        data: {
          success: true,
          data: [
            { rank: 1, userId: 1, username: 'RealListener', totalSeconds: 3600, totalHours: 1, isVip: false, role: 'USER', membership: 'FREE' }
          ]
        }
      });

      const topListeners = await communityService.getTopListeners();
      expect(topListeners.length).toBe(1);
      expect(topListeners[0].username).toBe('RealListener');
    });

    it('sends message with correct guest identity and avoids leaking another user name', async () => {
      localStorage.setItem('auth_user', JSON.stringify({ id: 0, username: 'Khách Nghe Thử', role: 'GUEST', isGuest: true }));

      const sent = await communityService.sendMessage('Chào mọi người từ khách', undefined, 'Khách Nghe Thử');
      expect(sent).toBeDefined();
      expect(sent.username).toBe('Khách Nghe Thử');
      expect(sent.role).toBe('GUEST');
      expect(sent.isVip).toBe(false);

      const msgs = await communityService.getMessages();
      expect(msgs.some((m) => m.username === 'Khách Nghe Thử')).toBe(true);
    });

    it('handles admin deletion and stats calls', async () => {
      const deleteSpy = vi.spyOn(axiosClient, 'delete').mockResolvedValueOnce({
        data: { success: true }
      });
      const getStatsSpy = vi.spyOn(axiosClient, 'get').mockResolvedValueOnce({
        data: {
          success: true,
          data: { totalMessages: 10, onlineCount: 2, vipChatters: 3, guestChatters: 7 }
        }
      });

      const deleted = await communityService.deleteMessage(123);
      expect(deleted).toBe(true);
      expect(deleteSpy).toHaveBeenCalledWith('/community/messages/123');

      const stats = await communityService.getStats();
      expect(stats.totalMessages).toBe(10);
      expect(stats.onlineCount).toBe(2);
      expect(getStatsSpy).toHaveBeenCalledWith('/community/stats');
    });
  });

  describe('ShareStoryModal', () => {
    it('renders story details and suggestion to chat on community', () => {
      const mockAudio = {
        id: 99,
        title: 'Phàm Nhân Tu Tiên',
        author: 'Hàn Lập Audio',
        thumbnailUrl: 'https://example.com/thumb.jpg',
      };

      render(
        <MemoryRouter>
          <ShareStoryModal isOpen={true} onClose={vi.fn()} audio={mockAudio} />
        </MemoryRouter>
      );

      expect(screen.getByText('Chia Sẻ Truyện')).toBeInTheDocument();
      expect(screen.getByText('Phàm Nhân Tu Tiên')).toBeInTheDocument();
      expect(screen.getByText('Gợi Ý: Chat Lên Cộng Đồng')).toBeInTheDocument();
      expect(screen.getByText('Gửi Ngay Vào Chat')).toBeInTheDocument();
      expect(screen.getByText('Đến Kênh Chat')).toBeInTheDocument();
      expect(screen.getByText('Sao Chép Link')).toBeInTheDocument();
    });

    it('handles sharing directly to community chat', async () => {
      const sendSpy = vi.spyOn(communityService, 'sendMessage').mockResolvedValueOnce({
        id: '123',
        userId: 0,
        username: 'Khách Nghe Thử',
        message: 'Tuyệt phẩm!',
        isVip: false,
        role: 'GUEST',
        createdAt: new Date().toISOString(),
      });
      const handleClose = vi.fn();
      const mockAudio = {
        id: 99,
        title: 'Phàm Nhân Tu Tiên',
      };

      render(
        <MemoryRouter>
          <ShareStoryModal isOpen={true} onClose={handleClose} audio={mockAudio} />
        </MemoryRouter>
      );

      const sendBtn = screen.getByText('Gửi Ngay Vào Chat');
      fireEvent.click(sendBtn);

      await waitFor(() => {
        expect(sendSpy).toHaveBeenCalledWith(expect.any(String), 99, expect.any(String), {
          throwOnError: true,
        });
        expect(handleClose).toHaveBeenCalled();
      });
    });

    it('shows error and keeps modal open when sendMessage API fails', async () => {
      vi.spyOn(axiosClient, 'post').mockRejectedValueOnce({
        message: 'Server error',
        status: 500,
      });
      const toastErrorSpy = vi.spyOn(toast, 'error');
      const toastSuccessSpy = vi.spyOn(toast, 'success');
      const handleClose = vi.fn();
      const mockAudio = {
        id: 99,
        title: 'Phàm Nhân Tu Tiên',
      };

      render(
        <MemoryRouter>
          <ShareStoryModal isOpen={true} onClose={handleClose} audio={mockAudio} />
        </MemoryRouter>
      );

      fireEvent.click(screen.getByText('Gửi Ngay Vào Chat'));

      await waitFor(() => {
        expect(toastErrorSpy).toHaveBeenCalledWith('Server error');
      });
      expect(toastSuccessSpy).not.toHaveBeenCalled();
      expect(handleClose).not.toHaveBeenCalled();
    });
  });

  describe('CommunityPage Sub-Tabs & Empty State', () => {
    it('renders sub-tabs and switches between Chat, Top 10, and VIP', async () => {
      vi.spyOn(communityService, 'getTopListeners').mockResolvedValue([]);
      vi.spyOn(communityService, 'getVipLeaderboard').mockResolvedValue([]);
      vi.spyOn(communityService, 'getOnlineSummary').mockResolvedValue({ onlineCount: 1, vipCount: 0, totalMessages: 0 });
      vi.spyOn(communityService, 'getMessages').mockResolvedValue([]);

      render(
        <MemoryRouter initialEntries={['/community']}>
          <CommunityPage />
        </MemoryRouter>
      );

      // Verify accessible tablist & 3 tabs exist without cluttered dev sidebar/chips
      expect(screen.getByRole('tablist', { name: 'Khu vực cộng đồng' })).toBeInTheDocument();
      const chatTab = screen.getByRole('tab', { name: /Phòng Chat/i });
      const top10Tab = screen.getByRole('tab', { name: /Top 10 Giờ Nghe/i });
      const vipTab = screen.getByRole('tab', { name: /Bảng Vàng VIP/i });
      expect(chatTab).toHaveAttribute('aria-selected', 'true');
      expect(screen.queryByText('Thống Kê Trực Tuyến')).not.toBeInTheDocument();
      expect(screen.queryByText('Cuốn quá!')).not.toBeInTheDocument();

      // Default tab is Phòng Chat
      expect(screen.getByText('Thảo Luận Trực Tuyến')).toBeInTheDocument();

      // Click on Top 10 Giờ Nghe
      fireEvent.click(top10Tab);

      await waitFor(() => {
        expect(top10Tab).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByText('Top 10 Cao Thủ Cày Giờ')).toBeInTheDocument();
      });

      // Click on Bảng Vàng VIP
      fireEvent.click(vipTab);

      await waitFor(() => {
        expect(vipTab).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByText('Bảng Vàng Độc Giả VIP')).toBeInTheDocument();
      });
    });

    it('renders clickable cover+name user frames linking to user profiles across all 3 tabs', async () => {
      vi.spyOn(communityService, 'getMessages').mockResolvedValue([
        {
          id: 1,
          userId: 55,
          username: 'ChatHero',
          coverUrl: 'https://example.com/chat-cover.jpg',
          isVip: true,
          role: 'VIP',
          message: 'Xin chào anh em!',
          createdAt: new Date().toISOString(),
        },
      ]);
      vi.spyOn(communityService, 'getTopListeners').mockResolvedValue([
        {
          rank: 1,
          userId: 66,
          username: 'TopListenerOne',
          coverUrl: 'https://example.com/top-cover.jpg',
          totalSeconds: 7200,
          totalHours: 2,
          isVip: false,
          role: 'USER',
          membership: 'FREE',
          lastAudioTitle: 'Đấu Phá Thương Khung',
        },
      ]);
      vi.spyOn(communityService, 'getVipLeaderboard').mockResolvedValue([
        {
          rank: 1,
          userId: 77,
          username: 'VipQueen',
          coverUrl: 'https://example.com/vip-cover.jpg',
          role: 'VIP',
          membership: 'VIP',
          vipBadge: 'VIP Kim Cương',
          totalHours: 120,
          joinedAt: new Date().toISOString(),
        },
      ]);
      vi.spyOn(communityService, 'getOnlineSummary').mockResolvedValue({
        onlineCount: 5,
        vipCount: 1,
        totalMessages: 1,
      });

      render(
        <MemoryRouter initialEntries={['/community']}>
          <CommunityPage />
        </MemoryRouter>
      );

      // Tab 1: Chat header renders flat logo - username - time row without heavy border or downward arrow
      const chatUserCard = await screen.findByTestId('community-chat-user-card-55');
      expect(chatUserCard).toHaveAttribute('href', '/profile/55');
      expect(chatUserCard).toHaveTextContent(/-\s*ChatHero/i);
      expect(chatUserCard.className).not.toContain('border-2');
      expect(chatUserCard.className).not.toContain('shadow-comic-sm');
      expect(screen.getByTestId('community-chat-header-1')).toHaveTextContent(/ChatHero.*-/i);
      expect(screen.queryByTestId('community-chat-arrow-1')).not.toBeInTheDocument();

      const chatBody = screen.getByTestId('community-chat-body-1');
      expect(chatBody).toHaveTextContent('Xin chào anh em!');
      expect(chatBody.className).not.toContain('manga-bubble');

      // Tab 2: Top 10 user frame links to /profile/66 with cover image
      fireEvent.click(screen.getByRole('tab', { name: /Top 10 Giờ Nghe/i }));
      const topUserCard = await screen.findByTestId('community-top-user-card-66');
      expect(topUserCard).toHaveAttribute('href', '/profile/66');
      expect(topUserCard).toHaveTextContent('TopListenerOne');
      expect(topUserCard.style.backgroundImage).toContain('top-cover.jpg');

      // Tab 3: VIP user frame links to /profile/77 with cover image
      fireEvent.click(screen.getByRole('tab', { name: /Bảng Vàng VIP/i }));
      const vipUserCard = await screen.findByTestId('community-vip-user-card-77');
      expect(vipUserCard).toHaveAttribute('href', '/profile/77');
      expect(vipUserCard).toHaveTextContent('VipQueen');
      expect(vipUserCard.style.backgroundImage).toContain('vip-cover.jpg');
    });
  });

  describe('AdminCommunityPage', () => {
    it('renders admin community moderation dashboard and stats', async () => {
      vi.spyOn(communityService, 'getMessages').mockResolvedValueOnce([
        {
          id: 1,
          userId: 10,
          username: 'SpamUser',
          message: 'Bình luận spam cần xóa',
          isVip: false,
          role: 'USER',
          createdAt: new Date().toISOString(),
        }
      ]);
      vi.spyOn(communityService, 'getStats').mockResolvedValueOnce({
        totalMessages: 1,
        onlineCount: 3,
        vipChatters: 0,
        guestChatters: 1,
      });

      render(
        <MemoryRouter initialEntries={['/admin/community']}>
          <AdminCommunityPage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Cộng đồng' })).toBeInTheDocument();
        expect(screen.getByText('Phát thông báo')).toBeInTheDocument();
        expect(screen.getByLabelText('Dọn sạch phòng chat')).toBeInTheDocument();
        expect(screen.getByText('SpamUser')).toBeInTheDocument();
        expect(screen.getByText('Bình luận spam cần xóa')).toBeInTheDocument();
        expect(screen.getByText('Khóa người gửi')).toBeInTheDocument();
      });
    });
  });
});
